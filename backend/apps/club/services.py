"""Saving, updating and using the club's templates."""

from __future__ import annotations

import hashlib
from pathlib import PurePosixPath
from typing import Any
from urllib.parse import unquote

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import transaction

from apps.assets.storage import delete_files_on_commit
from apps.designs.models import Design
from apps.designs.services import _thumbnail_copy, create_design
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
    except OSError:
        return None
    target = f"{FILES}{hashlib.sha256(data).hexdigest()}{path.suffix.lower()}"
    # shortcut: these copies count towards nobody's quota and are never deleted (designs made from a template
    # point at them), add a clean-up command if they grow too large.
    if not default_storage.exists(target):
        target = default_storage.save(target, ContentFile(data))
    return default_storage.url(target)


def with_own_files(document: dict) -> dict:
    """`document` with every uploaded file it shows replaced by a copy.

    Uploads belong to a member, who may delete them; a template must keep its pictures for everybody.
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
def create_template(user, *, title: str, is_private: bool, source: Design | ClubTemplate | dict):
    template = ClubTemplate(title=title, is_private=is_private, created_by=user)
    if isinstance(source, dict):
        _fill(template, source, None)
    else:
        _fill(template, source.document, source.thumbnail)
    if isinstance(source, Design):
        _remember_origin(source, template)
    return template


@transaction.atomic
def update_template(template: ClubTemplate, design: Design) -> ClubTemplate:
    """The template takes the design's content; designs already made from it stay as they are."""
    _fill(template, design.document, design.thumbnail)
    _remember_origin(design, template)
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
