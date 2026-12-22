"""`/inspo/<site>/` — one random picture of an inspiration site, for the dashboard's Inspo page.

The server only reads addresses: the site's list of pages and one page's `og:image` and `og:title`. The
browser loads the picture from the site itself; nothing is copied here. The sites are fixed, and like the
stock providers every request, redirects included, stays on the site's own host over https.
"""

from __future__ import annotations

import random
import re
import time
from dataclasses import dataclass
from datetime import date
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

import requests
from django.conf import settings
from django.core.cache import cache
from drf_spectacular.utils import OpenApiResponse, extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.exceptions import NotFound
from rest_framework.response import Response
from rest_framework.views import APIView

from . import providers
from .exceptions import InspoUnavailable
from .providers import ProviderError

USER_AGENT = "Doory-Inspo/1.0"
CACHE_SECONDS = 24 * 60 * 60
PAUSE_SECONDS = (
    20  # between two rounds of reading (TYPE01's robots.txt asks for it); every site gets the same
)
DEADLINE_SECONDS = 10.0
MAX_BYTES = 1_000_000  # of a list or a page; the rest is left unread
MAX_PAGES = 500  # of a site's list, picked at random once a day
MAX_SEEN = 50  # pictures kept to choose from during a pause
TRIES = 2  # a page may be gone or have no picture


@dataclass(frozen=True)
class Site:
    listing: str
    """The page (HTML, JSON or a sitemap) that names the site's pages."""
    page: str
    """Matches the address of one page in `listing`; a path is completed with the site's host."""


SITES = {
    "typographicposters": Site(
        "https://www.typographicposters.com/sitemaps/sitemap-posters.xml",
        r"https://www\.typographicposters\.com/[a-z0-9-]+/[0-9a-f]{24}\b",
    ),
    "visuelle": Site("https://visuelle.co.uk/", r"(?<=<a href=\")https://visuelle\.co\.uk/[a-z0-9-]+/(?=\")"),
    "type01": Site(
        "https://type-01.com/wp-json/wp/v2/posts?per_page=100&_fields=link",
        r"https://type-01\.com/[a-z0-9-]+/(?=\")",
    ),
    "itsnicethat": Site(
        "https://www.itsnicethat.com/media/poster", r"(?<=[\"'m])/(?:articles|features|news)/[a-z0-9-]+"
    ),
    "peopleofprint": Site(
        "https://peopleofprint.com/wp-json/wp/v2/posts?per_page=100&_fields=link",
        r"https://peopleofprint\.com/(?:[a-z0-9-]+/)+(?=\")",
    ),
}
# "Dali Fragrance — visuelle", "People of Print: Ugly Books": the tile already says whose picture it is.
_SITE_IN_TITLE = re.compile(
    r"^people of print:\s+"
    r"|\s+[-\u2013\u2014|]\s+(?:typo/graphic posters|visuelle|type ?01|it.s nice that|people of print).*$",
    re.IGNORECASE,
)


class _OpenGraph(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.found: dict[str, str] = {}

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "meta":
            values = dict(attrs)
            name = values.get("property") or values.get("name") or ""
            if name.startswith("og:") and values.get("content"):
                self.found.setdefault(name, values["content"] or "")


def _join(base: str, link: str) -> str:
    """`link` as a full address; "" when the site wrote a malformed one."""
    try:
        return urljoin(base, link)
    except ValueError:
        return ""


def _read(url: str) -> str:
    """The first MAX_BYTES of a page as text; ProviderError when the site can't or shouldn't be read."""
    host = (urlsplit(url).hostname or "").removeprefix("www.")
    hosts = frozenset({host, f"www.{host}"})
    deadline = time.monotonic() + DEADLINE_SECONDS
    for _hop in range(providers.MAX_REDIRECTS + 1):
        providers.check_https_host(url, hosts)
        if time.monotonic() > deadline:
            raise ProviderError("The site is too slow.")
        try:
            response = providers.http_get(
                url,
                headers={"User-Agent": USER_AGENT},
                timeout=providers.API_TIMEOUT,
                allow_redirects=False,
                stream=True,
            )
        except requests.RequestException as exc:
            raise ProviderError("The site could not be reached.") from exc
        try:
            if response.status_code in providers._REDIRECT_CODES:
                url = _join(url, response.headers.get("Location") or "")
                continue
            if response.status_code != 200:
                raise ProviderError(f"The site answered {response.status_code}.")
            body = b""
            for chunk in response.iter_content(
                4 * 1024
            ):  # small, so that a trickling site meets the deadline
                body += chunk
                if len(body) >= MAX_BYTES:
                    break
                if time.monotonic() > deadline:
                    raise ProviderError("The site is too slow.")
            return body[:MAX_BYTES].decode("utf-8", "replace")
        except requests.RequestException as exc:
            raise ProviderError("The site stopped answering.") from exc
        finally:
            response.close()
    raise ProviderError("Too many redirects.")


def _pages(name: str) -> list[str]:
    key = f"inspo:{name}:pages"
    pages = cache.get(key)
    if pages is None:
        site = SITES[name]
        listing = _read(site.listing).replace("\\/", "/")  # JSON may escape the slashes
        pages = sorted({urljoin(site.listing, match) for match in re.findall(site.page, listing)})
        if not pages:
            raise ProviderError("The site's list names no pages.")
        pages = random.sample(pages, min(len(pages), MAX_PAGES))
        cache.set(key, pages, CACHE_SECONDS)
    return pages


def _picture(page: str) -> dict[str, str] | None:
    parser = _OpenGraph()
    parser.feed(_read(page))
    image = providers._https_link(_join(page, parser.found.get("og:image", "")))
    if not image or image == page:
        return None
    if urlsplit(image).hostname == "jetpack.com":  # a share card: the title in large type over the picture
        return None
    title = _SITE_IN_TITLE.sub("", " ".join(parser.found.get("og:title", "").split()))
    return {"title": title[:200], "page_url": page, "image_url": image}


def random_picture(name: str) -> dict[str, str]:
    """A picture nobody asked for yet or, while the site is left in peace, one of those seen today."""
    key = f"inspo:{name}:seen:{date.today()}"
    seen: dict[str, dict[str, str]] = cache.get(key) or {}
    if cache.add(f"inspo:{name}:pause", 1, PAUSE_SECONDS):
        try:
            pages = _pages(name)
        except ProviderError:
            pages = []
        for page in random.sample(pages, min(len(pages), TRIES)):
            try:
                picture = seen.get(page) or _picture(page)
            except ProviderError:
                continue
            if picture:
                cache.set(key, dict([*seen.items(), (page, picture)][-MAX_SEEN:]), CACHE_SECONDS)
                return picture
    if not seen:
        raise ProviderError("No picture yet.")
    return random.choice(list(seen.values()))  # noqa: S311 (not a secret)


class InspoView(APIView):
    @extend_schema(
        responses={
            200: inline_serializer(
                "InspoPicture",
                {
                    "title": serializers.CharField(allow_blank=True),
                    "page_url": serializers.URLField(),
                    "image_url": serializers.URLField(help_text="On the site's own server."),
                },
            ),
            404: OpenApiResponse(description="INSPO_IMAGES_ENABLED is off, or no such site."),
            502: OpenApiResponse(description="The site gave no picture."),
        },
        tags=["inspo"],
    )
    def get(self, request, site: str):
        if not settings.INSPO_IMAGES_ENABLED or site not in SITES:
            raise NotFound()
        try:
            return Response(random_picture(site))
        except ProviderError as exc:
            raise InspoUnavailable() from exc
