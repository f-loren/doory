import uuid
from datetime import timedelta
from io import BytesIO

import pytest
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.assets.services import create_asset
from apps.club.models import ClubTemplate
from apps.designs.models import Design
from apps.designs.services import create_design

URL = "/api/v1/club-templates/"
ORIGIN = f"{URL}origin/"

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def _club(settings, tmp_path):
    settings.CLUB_EXPORT_ENABLED = True
    settings.MEDIA_ROOT = tmp_path


def member(name: str) -> APIClient:
    api = APIClient()
    api.user = User.objects.create_user(f"{name.lower()}@example.com", "pw-12345-abc", display_name=name)
    api.force_authenticate(api.user)
    return api


@pytest.fixture
def anna():
    return member("Anna")


@pytest.fixture
def bruno():
    return member("Bruno")


def picture(color: str = "red", kind: str = "PNG") -> bytes:
    out = BytesIO()
    Image.new("RGB", (40, 50), color).save(out, kind)
    return out.getvalue()


def document(*objects: dict, width: int = 1080) -> dict:
    page = {"id": str(uuid.uuid4()), "background": {"type": "solid", "color": "#ffffff"}}
    return {"schemaVersion": 1, "width": width, "height": 1350, "pages": [{**page, "objects": list(objects)}]}


def design_of(api, doc=None, title="Uscita", thumbnail=True) -> Design:
    image = ContentFile(picture(kind="WEBP")) if thumbnail else None
    return create_design(api.user, title=title, document=doc or document(), thumbnail=image)


def save(api, **data):
    return api.post(URL, {"title": "Carosello", **data}, format="json")


def test_off_without_the_club_and_for_visitors(anna, settings):
    assert APIClient().get(URL).status_code in (401, 403)
    settings.CLUB_EXPORT_ENABLED = False
    assert anna.get(URL).status_code == 404


def test_a_template_for_the_club_is_everybodys(anna, bruno):
    made = save(anna, design=str(design_of(anna).pk))
    assert made.status_code == 201, made.content
    assert (made.json()["author"], made.json()["mine"], made.json()["page_count"]) == ("Anna", True, 1)
    [seen] = bruno.get(URL).json()
    assert (seen["title"], seen["author"], seen["mine"]) == ("Carosello", "Anna", False)
    assert seen["thumbnail_url"]
    assert "document" not in seen

    new = design_of(bruno, document(width=2000))
    updated = bruno.patch(f"{URL}{seen['id']}/", {"design": str(new.pk)}, format="json")
    assert updated.status_code == 200
    detail = anna.get(f"{URL}{seen['id']}/").json()
    assert (detail["width"], detail["document"]["width"], detail["author"]) == (2000, 2000, "Anna")


def test_a_private_template_exists_for_its_author_only(anna, bruno):
    pk = save(anna, design=str(design_of(anna).pk), is_private=True).json()["id"]
    assert len(anna.get(URL).json()) == 1
    assert bruno.get(URL).json() == []
    assert bruno.get(f"{URL}{pk}/").status_code == 404
    assert bruno.post(f"{URL}{pk}/use/").status_code == 404
    assert bruno.patch(f"{URL}{pk}/", {"is_removed": True}, format="json").status_code == 404
    assert save(bruno, template=pk).status_code == 400


def test_nobody_can_save_somebody_elses_design(anna, bruno):
    theirs = str(design_of(anna).pk)
    assert save(bruno, design=theirs).status_code == 400
    pk = save(bruno, design=str(design_of(bruno).pk)).json()["id"]
    assert bruno.patch(f"{URL}{pk}/", {"design": theirs}, format="json").status_code == 400


def test_one_source_and_a_valid_document(anna):
    assert save(anna).status_code == 400
    assert save(anna, document={"pages": []}).status_code == 400
    assert save(anna, document=document({"id": "a", "type": "image", "src": "idb://x"})).status_code == 400
    assert save(anna, document=document()).status_code == 201


def test_removing_hides_and_restoring_brings_back(anna, bruno):
    made = save(anna, design=str(design_of(anna).pk)).json()
    url = f"{URL}{made['id']}/"
    removed = bruno.patch(url, {"is_removed": True}, format="json").json()
    assert (removed["is_removed"], removed["updated_at"]) == (True, made["updated_at"])
    assert anna.get(URL).json()[0]["is_removed"] is True
    assert anna.patch(url, {"is_removed": False}, format="json").json()["is_removed"] is False


def test_pictures_outlive_the_upload(anna, bruno):
    asset = create_asset(anna.user, picture(), name="foto.png")
    image = {"id": "a", "type": "image", "src": asset.file.url, "assetId": str(asset.pk)}
    group = {"id": "g", "type": "group", "objects": [{**image, "id": "b"}]}
    doc = document(image, group)
    doc["pages"][0]["background"] = {"type": "image", "src": asset.file.url}
    pk = save(anna, design=str(design_of(anna, doc).pk)).json()["id"]
    asset.delete()

    page = bruno.get(f"{URL}{pk}/").json()["document"]["pages"][0]
    [first, second] = page["objects"]
    src = first["src"]
    assert src.startswith("/media/club/files/") and src.endswith(".png")
    assert (page["background"]["src"], second["objects"][0]["src"]) == (src, src)
    assert "assetId" not in first
    assert default_storage.exists(src.removeprefix("/media/"))
    # Saved again, the picture is already the templates' own: no second copy.
    again = save(bruno, template=pk).json()["id"]
    assert bruno.get(f"{URL}{again}/").json()["document"]["pages"][0]["objects"][0]["src"] == src
    assert len(default_storage.listdir("club/files")[1]) == 1


def test_only_uploads_are_copied(anna):
    default_storage.save("private/secret.png", ContentFile(b"secret"))
    sources = ["/media/assets/../private/secret.png", "/media/assets/gone.png", "https://example.com/a.png"]
    doc = document(*({"id": str(i), "type": "image", "src": src} for i, src in enumerate(sources)))
    pk = save(anna, document=doc).json()["id"]
    objects = anna.get(f"{URL}{pk}/").json()["document"]["pages"][0]["objects"]
    assert [o["src"] for o in objects] == sources


def test_using_a_template_makes_a_design_that_remembers_it(anna, bruno):
    pk = save(anna, design=str(design_of(anna).pk)).json()["id"]
    used = bruno.post(f"{URL}{pk}/use/")
    assert used.status_code == 201
    design = Design.objects.get(pk=used.json()["id"])
    assert (design.owner, design.title, bool(design.thumbnail)) == (bruno.user, "Carosello", True)
    origin = bruno.get(ORIGIN, {"design": str(design.pk)}).json()
    assert (origin["id"], origin["changed"]) == (pk, False)
    assert anna.get(ORIGIN, {"design": str(design.pk)}).status_code == 204

    # Anna updates the template meanwhile; Bruno is told, and no longer once he has saved over it.
    ClubTemplate.objects.filter(pk=pk).update(updated_at=timezone.now() + timedelta(minutes=1))
    assert bruno.get(ORIGIN, {"design": str(design.pk)}).json()["changed"] is True
    bruno.patch(f"{URL}{pk}/", {"design": str(design.pk)}, format="json")
    assert bruno.get(ORIGIN, {"design": str(design.pk)}).json()["changed"] is False

    bruno.patch(f"{URL}{pk}/", {"is_removed": True}, format="json")
    assert bruno.get(ORIGIN, {"design": str(design.pk)}).status_code == 204


def test_origin_of_other_designs(anna):
    assert anna.get(ORIGIN, {"design": str(design_of(anna).pk)}).status_code == 204
    assert anna.get(ORIGIN, {"design": "nope"}).status_code == 404


def test_a_member_leaves_and_the_club_keeps_its_templates(anna, bruno, django_capture_on_commit_callbacks):
    save(anna, design=str(design_of(anna).pk))
    save(anna, design=str(design_of(anna).pk), is_private=True)
    assert len(default_storage.listdir("club/thumbs")[1]) == 2
    with django_capture_on_commit_callbacks(execute=True):
        anna.user.delete()
    [left] = bruno.get(URL).json()
    assert (left["author"], ClubTemplate.objects.count()) == ("", 1)
    assert len(default_storage.listdir("club/thumbs")[1]) == 1


def test_updating_replaces_the_thumbnail(anna, django_capture_on_commit_callbacks):
    made = save(anna, design=str(design_of(anna).pk)).json()
    with django_capture_on_commit_callbacks(execute=True):
        design = str(design_of(anna).pk)
        updated = anna.patch(f"{URL}{made['id']}/", {"design": design}, format="json").json()
    assert updated["thumbnail_url"] != made["thumbnail_url"]
    assert len(default_storage.listdir("club/thumbs")[1]) == 1


def test_a_template_made_from_a_document_gets_a_picture(anna, bruno, django_capture_on_commit_callbacks):
    made = save(anna, document=document()).json()
    assert made["thumbnail_url"] is None
    url = f"{URL}{made['id']}/thumbnail/"

    def send(api, data: bytes, name="image"):
        file = SimpleUploadedFile("t.webp", data)
        with django_capture_on_commit_callbacks(execute=True):
            return api.put(url, {name: file}, format="multipart")

    first = send(anna, picture()).json()
    assert first["thumbnail_url"]
    assert first["updated_at"] == made["updated_at"]
    old = ClubTemplate.objects.get().thumbnail.name
    assert send(bruno, picture("blue")).json()["thumbnail_url"] != first["thumbnail_url"]
    assert not default_storage.exists(old)

    assert send(anna, b"not a picture").status_code == 400
    assert send(anna, picture(), name="other").status_code == 400
    ClubTemplate.objects.update(is_private=True)
    assert send(bruno, picture()).status_code == 404


def test_the_document_on_screen_wins_over_the_stored_one(anna, bruno):
    design = design_of(anna)
    newer = document({"id": "t", "type": "textbox", "text": "Appena scritto"})
    made = save(anna, design=str(design.id), document=newer)
    assert made.status_code == 201, made.json()
    assert "Appena scritto" in str(anna.get(f"{URL}{made.json()['id']}/").json()["document"])
    assert anna.get(ORIGIN, {"design": str(design.id)}).json()["id"] == made.json()["id"]

    newest = document({"id": "t", "type": "textbox", "text": "Corretto"})
    detail = f"{URL}{made.json()['id']}/"
    assert (
        anna.patch(detail, {"design": str(design.id), "document": newest}, format="json").status_code == 200
    )
    assert "Corretto" in str(bruno.get(detail).json()["document"])
    assert anna.patch(detail, {"document": newest}, format="json").status_code == 400
    assert save(anna, design=str(design.id), template=made.json()["id"]).status_code == 400


def test_every_update_gives_the_thumbnail_a_new_address(anna, django_capture_on_commit_callbacks):
    design = design_of(anna)
    made = save(anna, design=str(design.id)).json()
    seen = [made["thumbnail_url"]]
    for _ in range(3):
        with django_capture_on_commit_callbacks(execute=True):
            answer = anna.patch(f"{URL}{made['id']}/", {"design": str(design.id)}, format="json")
        seen.append(answer.json()["thumbnail_url"])
    assert len(set(seen)) == 4
    template = ClubTemplate.objects.get(pk=made["id"])
    assert default_storage.exists(template.thumbnail.name)
    assert len(default_storage.listdir("club/thumbs")[1]) == 1


def test_pictures_of_private_templates_leave_with_the_account(anna, django_capture_on_commit_callbacks):
    def with_photo(color):
        asset = create_asset(anna.user, picture(color), name="foto.png")
        return document({"id": "i", "type": "image", "src": asset.file.url})

    shared, private = with_photo("green"), with_photo("blue")
    assert save(anna, document=shared).status_code == 201
    assert save(anna, document=shared, is_private=True).status_code == 201
    made = save(anna, document=private, is_private=True).json()
    assert len(default_storage.listdir("club/files")[1]) == 2
    design = str(design_of(anna, doc=with_photo("red")).pk)
    with django_capture_on_commit_callbacks(execute=True):
        assert anna.patch(f"{URL}{made['id']}/", {"design": design}, format="json").status_code == 200
    assert len(default_storage.listdir("club/files")[1]) == 2  # blue left with the content it was in
    with django_capture_on_commit_callbacks(execute=True):
        anna.user.delete()
    [kept] = default_storage.listdir("club/files")[1]
    assert kept in str(ClubTemplate.objects.get().document)


def test_an_odd_picture_address_is_left_alone(anna):
    odd = document({"id": "i", "type": "image", "src": "/media/assets/%00.png"})
    assert save(anna, document=odd).status_code == 201


def test_the_admin_does_not_date_the_content(anna, admin_client):
    template = ClubTemplate.objects.get(pk=save(anna, document=document()).json()["id"])
    page = reverse("admin:club_clubtemplate_change", args=[template.pk])
    answer = admin_client.post(page, {"title": "Altro nome", "is_removed": "on"})
    assert answer.status_code == 302
    changed = ClubTemplate.objects.get(pk=template.pk)
    assert (changed.title, changed.is_removed) == ("Altro nome", True)
    assert changed.updated_at == template.updated_at
