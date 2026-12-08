"""Lightweight DuckDuckGo HTML web search service (no API key required)."""
import html
import random
import re
import time
import urllib.parse
from typing import List, Tuple

import requests

_SEARCH_URL = "https://html.duckduckgo.com/html/"
_UA = "Mozilla/5.0"

_LINK_RE = re.compile(r'<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>(.*?)</a>', re.S)
_SNIP_RE = re.compile(r'class="[^"]*result__snippet[^"]*"[^>]*>(.*?)</(?:a|div|span)>', re.S)
_TAG_RE = re.compile(r"<[^>]+>")


def _clean(raw: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(_TAG_RE.sub("", raw))).strip()


def _decode_href(href: str) -> str:
    if "uddg=" in href:
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(href).query)
        return qs.get("uddg", [href])[0]
    return html.unescape(href)


def search_web_with_status(query: str, max_results: int = 5, retries: int = 3) -> Tuple[List[dict], bool]:
    """Search DuckDuckGo HTML and return (results, rate_limited).

    Retries with exponential backoff when DuckDuckGo answers 202/403/429.
    `rate_limited` is True only if every attempt was throttled.
    """
    q = (query or "").strip()
    if not q:
        return [], False

    rate_limited = False
    for attempt in range(retries):
        try:
            res = requests.post(
                _SEARCH_URL,
                data={"q": q},
                headers={"User-Agent": _UA},
                timeout=8,
            )
        except Exception as err:
            print(f"[web_search] Error searching '{q}': {err}", flush=True)
            return [], False

        if res.status_code in (202, 403, 429):
            rate_limited = True
            if attempt < retries - 1:
                time.sleep(2 * (attempt + 1) + random.random())
                continue
            return [], True
        if res.status_code != 200:
            return [], False

        links = _LINK_RE.findall(res.text)
        snippets = _SNIP_RE.findall(res.text)
        results: List[dict] = []
        for i, (href, raw_title) in enumerate(links[:max_results]):
            title = _clean(raw_title)
            url = _decode_href(href)
            snippet = _clean(snippets[i]) if i < len(snippets) else ""
            if title and url:
                results.append({"title": title, "url": url, "snippet": snippet})
        return results, False

    return [], rate_limited


def search_web(query: str, max_results: int = 5) -> List[dict]:
    """Search the web via DuckDuckGo HTML and return [{title, url, snippet}]."""
    results, _ = search_web_with_status(query, max_results=max_results)
    return results

_OPENVERSE_URL = "https://api.openverse.org/v1/images/"
_COMMONS_URL = "https://commons.wikimedia.org/w/api.php"
_SKIP_DOMAINS = ("images.rawpixel.com",)


def _is_true_transparent_png(url: str) -> bool:
    """Verify a candidate PNG actually has alpha transparency (reject baked-in fake checkerboards)."""
    if any(dom in url for dom in _SKIP_DOMAINS):
        return False
    try:
        import io
        from PIL import Image

        resp = requests.get(url, headers={"User-Agent": _UA}, timeout=6)
        if resp.status_code != 200 or len(resp.content) > 6_000_000:
            return False
        im = Image.open(io.BytesIO(resp.content))
        if im.mode in ("RGBA", "LA"):
            return im.getextrema()[-1][0] < 200
        return "transparency" in im.info
    except Exception:
        return False


def _search_wikimedia_graphics(query: str, max_results: int, png_only: bool) -> List[dict]:
    """Query Wikimedia Commons for freely licensed SVGs (rendered as transparent PNGs) or images."""
    q = (query or "").strip()
    if not q:
        return []
    search_expr = f"{q} filetype:drawing" if png_only else q
    try:
        res = requests.get(
            _COMMONS_URL,
            params={
                "action": "query",
                "generator": "search",
                "gsrnamespace": 6,
                "gsrsearch": search_expr,
                "gsrlimit": max(4, min(int(max_results) * 2, 14)),
                "prop": "imageinfo",
                "iiprop": "url|size|extmetadata",
                "iiurlwidth": 1200,
                "format": "json",
            },
            headers={"User-Agent": "chandra-ocr/1.0"},
            timeout=10,
        )
        if res.status_code != 200:
            return []
        pages = (res.json().get("query") or {}).get("pages") or {}
    except Exception:
        return []

    out: List[dict] = []
    for p in pages.values():
        ii = (p.get("imageinfo") or [{}])[0]
        url = str(ii.get("thumburl") or ii.get("url") or "")
        if not url.startswith("https://"):
            continue
        if png_only and ".png" not in url.lower():
            continue
        if png_only and not _is_true_transparent_png(url):
            continue
        meta = ii.get("extmetadata") or {}
        lic = ((meta.get("LicenseShortName") or {}).get("value") or "Wikimedia Commons")
        title = str(p.get("title") or "").removeprefix("File:").rsplit(".", 1)[0].replace("_", " ")[:90]
        out.append(
            {
                "title": title,
                "url": url,
                "thumbnail": url,
                "license": lic,
                "source": "wikimedia",
                "landing_url": str(ii.get("descriptionurl") or "https://commons.wikimedia.org"),
                "width": ii.get("thumbwidth") or ii.get("width"),
                "height": ii.get("thumbheight") or ii.get("height"),
            }
        )
        if len(out) >= max_results:
            break
    return out


def search_images(query: str, max_results: int = 6, png_only: bool = True) -> List[dict]:
    """Search openly licensed images (Wikimedia Commons + Openverse) with real transparency verification."""
    q = (query or "").strip()
    if not q:
        return []
    limit = max(1, min(int(max_results), 10))
    out: List[dict] = _search_wikimedia_graphics(q, limit, png_only=png_only)
    if len(out) >= limit:
        return out[:limit]

    params = {"q": q, "page_size": 10, "mature": "false"}
    if png_only:
        params["extension"] = "png"
    try:
        res = requests.get(_OPENVERSE_URL, params=params, headers={"User-Agent": "chandra-ocr/1.0"}, timeout=12)
        if res.status_code == 200:
            for r in (res.json().get("results") or []):
                url = str(r.get("url") or "")
                if not url.startswith("https://") or any(dom in url for dom in _SKIP_DOMAINS):
                    continue
                if png_only and not _is_true_transparent_png(url):
                    continue
                out.append(
                    {
                        "title": str(r.get("title") or "")[:90],
                        "url": url,
                        "thumbnail": str(r.get("thumbnail") or ""),
                        "license": f"{r.get('license') or ''} {r.get('license_version') or ''}".strip(),
                        "source": str(r.get("source") or r.get("provider") or ""),
                        "landing_url": str(r.get("foreign_landing_url") or ""),
                        "width": r.get("width"),
                        "height": r.get("height"),
                    }
                )
                if len(out) >= limit:
                    break
    except Exception as err:
        print(f"[web_search] image search failed for '{q}': {err}", flush=True)
    return out[:limit]
