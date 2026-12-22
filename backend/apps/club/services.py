"""Saving, updating and using the club's templates."""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import PurePosixPath
from typing import Any
from urllib.parse import unquote

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import models, transaction

from apps.assets.storage import delete_files, delete_files_on_commit
from apps.designs.models import Design, DesignVersion
from apps.designs.services import _thumbnail_copy, create_design, read_thumbnail
from apps.designs.validators import describe_document

from .models import ClubTemplate, TemplateOrigin

UPLOADS = "assets/"
FILES = "club/files/"


def _keep_file(name: str) -> str | None:
    """Copy an uploaded file to the templates' own folder, named by its content; None if it is gone."""
    path = PurePosixPath(name)
    if ".." in path.parts:
        return None
    try:
        with default_storage.open(name, "rb") as handle:
            data = handle.read()
    except (OSError, ValueError):
        return None
    target = f"{FILES}{hashlib.sha256(data).hexdigest()}{path.suffix.lower()}"
    # shortcut: these copies count towards nobody's quota and stay while the club lives (designs made from a
    # template point at them), add a clean-up command if they grow too large.
    if not default_storage.exists(target):
        target = default_storage.save(target, ContentFile(data))
    return default_storage.url(target)


def delete_unused_files_on_commit(document: dict) -> None:
    """Delete the copies `document` shows, unless another template, a design or one of its versions does."""
    names = set(re.findall(rf"{FILES}[0-9a-f]{{64}}\.\w+", json.dumps(document)))
    owners: tuple[type[models.Model], ...] = (ClubTemplate, Design, DesignVersion)

    def shown(name: str) -> bool:
        # shortcut: reads every document once per picture, and misses one being saved right now; keep
        # a table of the copies in use if clubs grow large.
        return any(owner.objects.filter(document__icontains=name).exists() for owner in owners)

    def delete() -> None:
        delete_files(default_storage, [name for name in names if not shown(name)])

    transaction.on_commit(delete)


def with_own_files(document: dict) -> dict:
    """`document` with every uploaded file it shows replaced by a copy.

    Uploads belong to a member, who may delete them; a template must keep its pictures for everybody.
    shortcut: a font a member uploaded stays theirs, and others get the editor's "not available" notice;
    copy fonts too if clubs use ones that are not in the catalogue (`sync_fonts`).
    """
    prefix = default_storage.url(UPLOADS)
    copies: dict[str, str] = {}

    def visit(node: Any) -> Any:
        if isinstance(node, list):
            return [visit(item) for item in node]
        if isinstance(node, dict):
            out = {key: visit(value) for key, value in node.items()}
            if out.get("src") != node.get("src"):
                out.pop("assetId", None)  # the copy is no longer that member's upload
            return out
        if isinstance(node, str) and node.startswith(prefix):
            if node not in copies:
                copies[node] = _keep_file(UPLOADS + unquote(node[len(prefix) :].split("?")[0])) or node
            return copies[node]
        return node

    return visit(document)


def _fill(template: ClubTemplate, document: dict, thumbnail) -> None:
    """Put `document` (already validated) and a copy of `thumbnail` in `template`, and save it."""
    info = describe_document(document)
    if template.is_private:
        delete_unused_files_on_commit(template.document)
    template.document = with_own_files(document)
    template.width, template.height = info.width, info.height
    template.page_count, template.preset = info.page_count, info.preset
    previous, picture = template.thumbnail.name, _thumbnail_copy(thumbnail)
    if picture:
        template.thumbnail.save(f"{template.id}.webp", picture, save=False)
        delete_files_on_commit(template.thumbnail.storage, [previous])
    template.save()


def _remember_origin(design: Design, template: ClubTemplate) -> None:
    TemplateOrigin.objects.update_or_create(
        design=design, defaults={"template": template, "seen_at": template.updated_at}
    )


@transaction.atomic
def create_template(
    user,
    *,
    title: str,
    is_private: bool,
    design: Design | None = None,
    document: dict | None = None,
    template: ClubTemplate | None = None,
) -> ClubTemplate:
    """From a design, a document or another template; `document` wins over what the design has stored."""
    source = design or template
    made = ClubTemplate(title=title, is_private=is_private, created_by=user)
    _fill(made, document or source.document, source.thumbnail if source else None)
    if design:
        _remember_origin(design, made)
    return made


@transaction.atomic
def update_template(template: ClubTemplate, design: Design, document: dict | None = None) -> ClubTemplate:
    """The template takes the design's content; designs already made from it stay as they are."""
    _fill(template, document or design.document, design.thumbnail)
    _remember_origin(design, template)
    return template


@transaction.atomic
def set_thumbnail(template: ClubTemplate, uploaded) -> ClubTemplate:
    """A picture for a template made from a document alone; `updated_at` stays, the content is the same."""
    previous = template.thumbnail.name
    template.thumbnail.save(f"{template.id}.webp", read_thumbnail(uploaded), save=False)
    template.save(update_fields=["thumbnail"])
    delete_files_on_commit(template.thumbnail.storage, [previous])
    return template


@transaction.atomic
def use_template(user, template: ClubTemplate) -> Design:
    design = create_design(
        user,
        title=template.title,
        document=template.document,
        thumbnail=_thumbnail_copy(template.thumbnail),
    )
    _remember_origin(design, template)
    return design
