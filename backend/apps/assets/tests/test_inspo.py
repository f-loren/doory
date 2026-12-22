import json

import pytest
import requests
from django.core.cache import cache

from apps.assets import inspo, providers

from .test_stock import FakeNetwork, FakeResponse

POSTER = "https://www.typographicposters.com/fons-hickmann-m23/6b29859dfac12e2d7371152a"
POSTER_IMAGE = "https://images.typographicposters.com/poster/fons-hickmann-m23/raketfestival.jpg"
SITEMAP = inspo.SITES["typographicposters"].listing


@pytest.fixture(autouse=True)
def _on(settings):
    settings.INSPO_IMAGES_ENABLED = True


@pytest.fixture
def net(monkeypatch):
    network = FakeNetwork()
    monkeypatch.setattr(providers, "http_get", network)
    return network


def page(title="", image=""):
    metas = "".join(
        f'<meta property="og:{name}" content="{value}">'
        for name, value in {"title": title, "image": image}.items()
        if value
    )
    return FakeResponse(body=f"<html><head>{metas}</head><body></body></html>".encode())


def listing(*locations):
    return FakeResponse(body="".join(f"<url><loc>{loc}</loc></url>" for loc in locations).encode())


def get(api, site="typographicposters"):
    return api.get(f"/api/v1/inspo/{site}/")


def test_a_picture_with_its_title_and_page(api, net):
    net.add(SITEMAP, listing("https://www.typographicposters.com/about", POSTER))
    net.add(
        POSTER, page("Raketfestival, 2026, by fons hickmann &amp; co - typo/graphic posters", POSTER_IMAGE)
    )
    res = get(api)
    assert res.status_code == 200
    assert res.json() == {
        "title": "Raketfestival, 2026, by fons hickmann & co",
        "page_url": POSTER,
        "image_url": POSTER_IMAGE,
    }
    assert net.urls() == [SITEMAP, POSTER]
    assert all(call["headers"] == {"User-Agent": inspo.USER_AGENT} for call in net.calls)


@pytest.mark.parametrize(
    ("site", "body", "expected"),
    [
        (
            "visuelle",
            '<a href="https://visuelle.co.uk/nubank/">x</a><a href="https://visuelle.co.uk/">home</a>'
            '<img src="https://visuelle.co.uk/wp-content/uploads/a.webp"><a href="https://example.com/a/">x</a>'
            '<link rel="alternate" href="https://visuelle.co.uk/feed/">',
            ["https://visuelle.co.uk/nubank/"],
        ),
        (
            "type01",
            json.dumps([{"link": "https://type-01.com/spark-and-swift/"}]).replace("/", "\\/"),
            ["https://type-01.com/spark-and-swift/"],
        ),
        (
            "itsnicethat",
            '<a href="/articles/estefan-richter-031226">x</a><a href="/media/poster?page=2">2</a>'
            '<a href="https://www.itsnicethat.com/features/top-25-141226">x</a>',
            [
                "https://www.itsnicethat.com/articles/estefan-richter-031226",
                "https://www.itsnicethat.com/features/top-25-141226",
            ],
        ),
        (
            "peopleofprint",
            json.dumps([{"link": "https://peopleofprint.com/shop/ugly-books/"}]).replace("/", "\\/"),
            ["https://peopleofprint.com/shop/ugly-books/"],
        ),
    ],
)
def test_the_pages_a_site_lists(net, site, body, expected):
    net.add(inspo.SITES[site].listing, FakeResponse(body=body.encode()))
    assert sorted(inspo._pages(site)) == expected


def test_the_site_is_left_in_peace_between_two_openings(api, net):
    net.add(SITEMAP, listing(POSTER))
    net.add(POSTER, page("Poster", POSTER_IMAGE))
    first = get(api).json()
    assert get(api).json() == first
    assert len(net.calls) == 2
    cache.delete("inspo:typographicposters:pause")
    assert get(api).json() == first
    assert len(net.calls) == 2  # the list and the page were read today


def test_a_failing_site_shows_a_picture_seen_today(api, net):
    net.add(SITEMAP, listing(POSTER))
    net.add(POSTER, page("Poster", POSTER_IMAGE))
    first = get(api).json()
    cache.delete("inspo:typographicposters:pause")
    cache.set("inspo:typographicposters:pages", [POSTER + "?gone"])
    net.add(POSTER + "?gone", requests.ConnectionError())
    assert get(api).json() == first


@pytest.mark.parametrize("gone", [FakeResponse(status=404), requests.ReadTimeout()])
def test_a_page_that_is_gone_leaves_room_for_another(api, net, monkeypatch, gone):
    monkeypatch.setattr(inspo.random, "sample", lambda pages, count: sorted(pages)[:count])
    dead = "https://www.typographicposters.com/a/" + "0" * 24
    net.add(SITEMAP, listing(dead, POSTER))
    net.add(dead, gone)
    net.add(POSTER, page("Poster", POSTER_IMAGE))
    assert get(api).json()["page_url"] == POSTER


@pytest.mark.parametrize(
    "answer",
    [
        FakeResponse(status=403),
        FakeResponse(body=b"nothing here"),
        FakeResponse(status=302, headers={"Location": "https://169.254.169.254/latest/"}),
        FakeResponse(status=302, headers={"Location": "http://www.typographicposters.com/a"}),
        FakeResponse(status=302, headers={"Location": "https://[x/a"}),
        FakeResponse(chunk_error=requests.ConnectionError()),
        requests.ConnectTimeout(),
    ],
)
def test_a_site_that_gives_nothing_is_a_502(api, net, answer):
    net.add(SITEMAP, answer)
    res = get(api)
    assert res.status_code == 502
    assert res.json()["error"]["code"] == "inspo_unavailable"
    assert net.urls() == [SITEMAP]


@pytest.mark.parametrize(
    "image",
    ["", "https://[x/a.jpg", "http://images.example.com/a.jpg", "javascript:alert(1)", "data:image/png,x"],
)
def test_only_https_pictures(api, net, image):
    net.add(SITEMAP, listing(POSTER))
    net.add(POSTER, page("Poster", image))
    assert get(api).status_code == 502


def test_share_cards_with_the_title_over_the_picture_are_skipped(net):
    url = "https://peopleofprint.com/shop/ugly-books/"
    net.add(url, page("Ugly Books", "https://jetpack.com/redirect/?source=sigenerate&amp;query=t%3Dx"))
    assert inspo._picture(url) is None


def test_the_site_is_not_named_again_in_the_title(net):
    url = "https://peopleofprint.com/shop/ugly-books/"
    net.add(url, page("People of Print: Ugly Books", "https://peopleofprint.com/a.jpg"))
    assert inspo._picture(url)["title"] == "Ugly Books"


def test_redirects_stay_on_the_site(net):
    net.add(
        "https://type-01.com/a/", FakeResponse(status=301, headers={"Location": "https://www.type-01.com/b/"})
    )
    net.add("https://www.type-01.com/b/", page("B", "/b.jpg"))
    assert inspo._picture("https://type-01.com/a/")["image_url"] == "https://type-01.com/b.jpg"


def test_a_long_page_is_read_only_at_its_start(net):
    net.add(POSTER, FakeResponse(body=b"x" * (inspo.MAX_BYTES + 10)))
    assert len(inspo._read(POSTER)) == inspo.MAX_BYTES


def test_off_unknown_site_and_signed_out(api, net, settings, client):
    assert get(api, "example").status_code == 404
    assert get(client).status_code in (401, 403)
    settings.INSPO_IMAGES_ENABLED = False
    assert get(api).status_code == 404
    assert net.calls == []
