from django.core.files.uploadedfile import SimpleUploadedFile
import requests

from apps.exports import views

URL = "/api/v1/exports/club-save/"


def _upload(name="rivista.pdf", content=b"%PDF-1.4 data", content_type="application/pdf"):
    return SimpleUploadedFile(name, content, content_type=content_type)


def test_disabled_when_flag_or_library_missing(client, settings):
    settings.CLUB_EXPORT_ENABLED = False
    settings.LIBRARY_URL = "https://home.frameclubfirenze.org/doory"
    settings.LIBRARY_KEY = "secret"
    assert client.post(URL, {"folder": "Fanzine", "filename": "a.pdf", "file": _upload()}, format="multipart").status_code == 404

    settings.CLUB_EXPORT_ENABLED = True
    settings.LIBRARY_KEY = ""
    assert client.post(URL, {"folder": "Fanzine", "filename": "a.pdf", "file": _upload()}, format="multipart").status_code == 404


def test_anonymous_gets_401(anon, settings):
    settings.CLUB_EXPORT_ENABLED = True
    settings.LIBRARY_URL = "https://home.frameclubfirenze.org/doory"
    settings.LIBRARY_KEY = "secret"
    assert anon.post(URL, {"folder": "Fanzine", "filename": "a.pdf", "file": _upload()}, format="multipart").status_code == 401


def test_rejects_invalid_folder_or_missing_file(client, settings):
    settings.CLUB_EXPORT_ENABLED = True
    settings.LIBRARY_URL = "https://home.frameclubfirenze.org/doory"
    settings.LIBRARY_KEY = "secret"
    assert client.post(URL, {"folder": "Personale", "filename": "a.pdf", "file": _upload()}, format="multipart").status_code == 400
    assert client.post(URL, {"folder": "Grafiche", "filename": "a.pdf"}, format="multipart").status_code == 400


def test_forwards_file_to_frameclub_and_returns_201(client, user, settings, monkeypatch):
    settings.CLUB_EXPORT_ENABLED = True
    settings.LIBRARY_URL = "https://home.frameclubfirenze.org/doory/"
    settings.LIBRARY_KEY = "club-secret"
    user.display_name = "Lorenzo"
    user.save()

    captured = {}

    class FakeResponse:
        status_code = 201

        def json(self):
            return {
                "nome": "numero-1.pdf",
                "cartella": "Fanzine",
                "percorso": "gruppo/Fanzine/numero-1.pdf",
                "url": "https://home.frameclubfirenze.org/archivio/documenti?c=gruppo/Fanzine",
            }

    def fake_post(url, headers=None, data=None, files=None, timeout=None):
        captured["url"] = url
        captured["headers"] = headers
        captured["data"] = data
        captured["filename"] = files["file"][0]
        captured["body"] = files["file"][1].read()
        return FakeResponse()

    monkeypatch.setattr(views, "club_save_post", fake_post)
    res = client.post(URL, {"folder": "Fanzine", "filename": "numero-1.pdf", "file": _upload("numero-1.pdf", b"%PDF-ok")}, format="multipart")
    assert res.status_code == 201
    assert res.json()["percorso"] == "gruppo/Fanzine/numero-1.pdf"
    assert captured["url"] == "https://home.frameclubfirenze.org/doory/documenti"
    assert captured["headers"] == {"Authorization": "Bearer club-secret"}
    assert captured["data"] == {"cartella": "Fanzine", "nome": "numero-1.pdf", "autore": "Lorenzo"}
    assert captured["filename"] == "numero-1.pdf"
    assert captured["body"] == b"%PDF-ok"


def test_returns_400_when_frameclub_unreachable(client, settings, monkeypatch):
    settings.CLUB_EXPORT_ENABLED = True
    settings.LIBRARY_URL = "https://home.frameclubfirenze.org/doory"
    settings.LIBRARY_KEY = "club-secret"

    def fail_post(*args, **kwargs):
        raise requests.ConnectionError("boom")

    monkeypatch.setattr(views, "club_save_post", fail_post)
    res = client.post(URL, {"folder": "Grafiche", "filename": "slide.zip", "file": _upload("slide.zip", b"PK")}, format="multipart")
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "club_unreachable"
