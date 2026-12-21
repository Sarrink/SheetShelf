"""IMSLP API search and HTML metadata parser."""

from __future__ import annotations

import html as html_lib
import re
from urllib.parse import quote

import httpx
from bs4 import BeautifulSoup, Tag

from app.models import (
    EditionFile,
    EditionGroup,
    SearchResponse,
    SearchResult,
    WorkDetailsResponse,
    WorkMetadata,
)

IMSLP_BASE_URL = "https://imslp.org"
IMSLP_API_URL = f"{IMSLP_BASE_URL}/api.php"
DEFAULT_USER_AGENT = (
    "SheetShelf/0.1 (+https://github.com/local/sheetshelf) "
    "httpx"
)

_IMAGE_INDEX_RE = re.compile(r"Special:ImagefromIndex/(\d+)")
_SIZE_RE = re.compile(r"(\d+(?:\.\d+)?\s*(?:KB|MB|GB))", re.IGNORECASE)
_PAGES_RE = re.compile(r"(\d+\s*pp\.)", re.IGNORECASE)
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_WHITESPACE_RE = re.compile(r"\s+")
_TITLE_COMPOSER_RE = re.compile(r"^(.*?)\s*\(([^()]+)\)\s*$")
_SCORE_TAB_RE = re.compile(r"^tab(?!Audio|Naxos)[A-Za-z0-9_]+$")
_TAB_COUNT_RE = re.compile(r"\s*\(\s*\d+\s*\)\s*$")
_NOANON_BRACKET_RE = re.compile(r"\s*\[[^\]]*(?:tag|del|mrg)[^\]]*\]\s*$", re.IGNORECASE)

_SECTION_LABELS: dict[str, str] = {
    "tabScore1": "Full Scores",
    "tabScore2": "Parts",
    "tabScore3": "Vocal Scores",
    "tabScore4": "Braille Scores",
    "tabScore5": "Libretti",
    "tabScore6": "Other",
    "tabScore7": "Source Files",
    "tabArrTrans": "Arrangements and Transcriptions",
    "tabLibretto": "Librettos",
}


class IMSLPNotFoundError(Exception):
    """Raised when an IMSLP work page does not exist."""


class IMSLPUpstreamError(Exception):
    """Raised when IMSLP returns an unexpected error or cannot be reached."""


def _clean_text(text: str) -> str:
    return _WHITESPACE_RE.sub(" ", html_lib.unescape(text)).strip()


def _strip_html(raw: str) -> str:
    return _clean_text(_HTML_TAG_RE.sub(" ", raw))


def _resolve_imslp_url(src: str) -> str:
    url = src.strip()
    if url.startswith("//"):
        return f"https:{url}"
    if url.startswith("/"):
        return f"{IMSLP_BASE_URL}{url}"
    return url


def build_imslp_wiki_url(page_title: str) -> str:
    normalized = page_title.strip().replace(" ", "_")
    return f"{IMSLP_BASE_URL}/wiki/{quote(normalized, safe='()_,.-:')}"


def split_imslp_title(page_title: str) -> tuple[str, str | None]:
    """Split 'Work Title (Composer, First)' into ('Work Title', 'Composer, First')."""
    cleaned = _clean_text(page_title.replace("_", " "))
    match = _TITLE_COMPOSER_RE.match(cleaned)
    if not match:
        return cleaned, None
    title_part = match.group(1).strip()
    composer_part = match.group(2).strip()
    if not title_part:
        return cleaned, None
    return title_part, composer_part


def validate_page_title(page_title: str) -> str:
    cleaned = page_title.strip()
    if not cleaned:
        raise ValueError("Page title must not be empty.")
    if "://" in cleaned or cleaned.startswith("/") or ".." in cleaned:
        raise ValueError("Invalid IMSLP page title.")
    if any(ch in cleaned for ch in ("\r", "\n", "\x00")):
        raise ValueError("Invalid characters in IMSLP page title.")
    return cleaned


def _parse_metadata_table(soup: BeautifulSoup, page_title: str) -> WorkMetadata:
    fallback_title, fallback_composer = split_imslp_title(page_title)
    fields: dict[str, str] = {}

    wi_body = soup.find("div", class_="wi_body")
    if isinstance(wi_body, Tag):
        for row in wi_body.find_all("tr"):
            th = row.find("th")
            td = row.find("td")
            if not isinstance(th, Tag) or not isinstance(td, Tag):
                continue
            key = _clean_text(th.get_text(" ", strip=True)).lower()
            value = _clean_text(td.get_text(" ", strip=True))
            if value:
                fields[key] = value

    def pick(*prefixes: str) -> str | None:
        for prefix in prefixes:
            for k, v in fields.items():
                if k.startswith(prefix):
                    return v
        return None

    title = pick("work title") or fallback_title

    # Prefer exact 'composer' row so we don't accidentally match 'composer time period'.
    exact_composer: str | None = None
    for k, v in fields.items():
        if k == "composer":
            exact_composer = v
            break

    return WorkMetadata(
        page_title=page_title.replace("_", " ").strip(),
        title=title,
        composer=exact_composer or fallback_composer,
        opus_catalogue=pick("opus/catalogue", "opus/cat"),
        key=pick("key"),
        movements=pick("movements/sections", "mov'ts/sec's"),
        year_of_composition=pick("year/date of composition", "y/d of comp"),
        first_publication=pick("first pub"),
        instrumentation=pick("instrumentation"),
        piece_style=pick("piece style"),
        imslp_url=build_imslp_wiki_url(page_title),
    )


def _extract_tab_labels(soup: BeautifulSoup) -> dict[str, str]:
    labels: dict[str, str] = {}
    for a in soup.find_all("a", href=re.compile(r"^#tab")):
        href = str(a.get("href") or "")
        tab_id = href.lstrip("#")
        raw = _clean_text(a.get_text(" ", strip=True))
        cleaned = _TAB_COUNT_RE.sub("", raw).strip()
        if tab_id and cleaned:
            labels[tab_id] = cleaned
    return labels


def _extract_section_label(tab_div: Tag, tab_labels: dict[str, str]) -> str:
    tab_id = str(tab_div.get("id") or "")
    h3 = tab_div.find("h3", class_="nojs", recursive=False)
    if isinstance(h3, Tag):
        txt = _clean_text(h3.get_text(" ", strip=True))
        if txt:
            return txt
    if tab_id in tab_labels:
        return tab_labels[tab_id]
    if tab_id in _SECTION_LABELS:
        return _SECTION_LABELS[tab_id]
    return "Scores"


def _extract_edition_info(
    we_block: Tag,
) -> tuple[str | None, str | None, str | None, str | None]:
    publisher: str | None = None
    editor: str | None = None
    copyright_str: str | None = None
    thumbnail_url: str | None = None

    info_table = we_block.find("table", class_="we_edition_info")
    if isinstance(info_table, Tag):
        for row in info_table.find_all("tr"):
            th = row.find("th", recursive=False)
            td = row.find("td", recursive=False)
            if not isinstance(th, Tag) or not isinstance(td, Tag):
                continue
            # Skip outer wrapper rows that contain nested tables
            if td.find("table"):
                continue
            label = _clean_text(th.get_text(" ", strip=True)).lower()
            # Clone/strip .noanon admin controls from copyright text
            value = _clean_text(td.get_text(" ", strip=True))
            if not value:
                continue
            if label.startswith("pub"):
                publisher = value
            elif label.startswith("editor"):
                editor = value
            elif label.startswith("copyright"):
                cleaned_cp = _NOANON_BRACKET_RE.sub("", value).strip()
                copyright_str = cleaned_cp or value

        img = info_table.find("img")
        if isinstance(img, Tag):
            src = img.get("data-src") or img.get("src")
            if isinstance(src, str) and src.strip():
                thumbnail_url = _resolve_imslp_url(src)

    return editor, publisher, copyright_str, thumbnail_url


def _parse_file_entry(file_div: Tag) -> EditionFile | None:
    classes = file_div.get("class") or []
    if "we_audio_top" in classes:
        return None

    dl_link: Tag | None = None
    file_id: str | None = None
    for a in file_div.find_all("a", href=True):
        href = str(a["href"])
        match = _IMAGE_INDEX_RE.search(href)
        if match:
            dl_link = a
            file_id = match.group(1)
            break

    if not dl_link or not file_id:
        return None

    description = _clean_text(dl_link.get_text(" ", strip=True)) or f"File #{file_id}"

    file_size: str | None = None
    pages: str | None = None
    info_span = file_div.find("span", class_="we_file_info2")
    if isinstance(info_span, Tag):
        info_text = _clean_text(info_span.get_text(" ", strip=True))
        size_match = _SIZE_RE.search(info_text)
        if size_match:
            file_size = size_match.group(1).replace(" ", "")
        pages_match = _PAGES_RE.search(info_text)
        if pages_match:
            pages = _clean_text(pages_match.group(1))

    return EditionFile(
        file_id=file_id,
        description=description,
        pages=pages,
        file_size=file_size,
        imslp_download_url=f"{IMSLP_BASE_URL}/wiki/Special:ImagefromIndex/{file_id}",
    )


def _format_subsection(h4: str | None, h5: str | None) -> str | None:
    if h4 and h5:
        return f"{h4} · {h5}"
    return h5 or h4


def _parse_we_block(
    we_block: Tag,
    section: str,
    subsection: str | None,
    seen_file_ids: set[str],
) -> EditionGroup | None:
    editor, publisher, copyright_str, thumbnail_url = _extract_edition_info(we_block)
    file_divs = [
        div
        for div in we_block.find_all("div", id=re.compile(r"^IMSLP\d+$"))
        if isinstance(div, Tag)
    ]

    files: list[EditionFile] = []
    if file_divs:
        for file_div in file_divs:
            entry = _parse_file_entry(file_div)
            if entry and entry.file_id not in seen_file_ids:
                seen_file_ids.add(entry.file_id)
                files.append(entry)
    else:
        entry = _parse_file_entry(we_block)
        if entry and entry.file_id not in seen_file_ids:
            seen_file_ids.add(entry.file_id)
            files.append(entry)

    if not files:
        return None

    return EditionGroup(
        edition_id=files[0].file_id,
        section=section,
        subsection=subsection,
        editor=editor,
        publisher=publisher,
        copyright=copyright_str,
        thumbnail_url=thumbnail_url,
        files=files,
    )


def parse_work_html(page_title: str, html: str) -> WorkDetailsResponse:
    """Parse an IMSLP work wiki page into structured metadata and grouped sheet music editions."""
    soup = BeautifulSoup(html, "lxml")
    metadata = _parse_metadata_table(soup, page_title)
    tab_labels = _extract_tab_labels(soup)

    editions: list[EditionGroup] = []
    seen_file_ids: set[str] = set()

    for tab_div in soup.find_all("div", id=_SCORE_TAB_RE):
        if not isinstance(tab_div, Tag):
            continue
        section = _extract_section_label(tab_div, tab_labels)
        current_h4: str | None = None
        current_h5: str | None = None

        for child in tab_div.children:
            if not isinstance(child, Tag):
                continue
            tag_name = child.name.lower()
            if tag_name == "h4":
                txt = _clean_text(child.get_text(" ", strip=True))
                current_h4 = txt or None
                current_h5 = None
            elif tag_name == "h5":
                txt = _clean_text(child.get_text(" ", strip=True))
                current_h5 = txt or None
            elif tag_name == "div" and "we" in (child.get("class") or []):
                group = _parse_we_block(
                    child,
                    section=section,
                    subsection=_format_subsection(current_h4, current_h5),
                    seen_file_ids=seen_file_ids,
                )
                if group:
                    editions.append(group)
            elif tag_name == "div":
                # Handle rare nested containers inside a tab div
                for nested_we in child.find_all("div", class_="we"):
                    if isinstance(nested_we, Tag):
                        group = _parse_we_block(
                            nested_we,
                            section=section,
                            subsection=_format_subsection(current_h4, current_h5),
                            seen_file_ids=seen_file_ids,
                        )
                        if group:
                            editions.append(group)

    return WorkDetailsResponse(metadata=metadata, editions=editions)


def parse_search_payload(query: str, payload: dict) -> SearchResponse:
    """Convert IMSLP MediaWiki search JSON into clean SearchResponse, skipping redirects."""
    raw_items = payload.get("query", {}).get("search", [])
    results: list[SearchResult] = []
    for item in raw_items:
        raw_snippet = str(item.get("snippet", ""))
        if raw_snippet.lstrip().upper().startswith("#REDIRECT"):
            continue
        page_title = str(item.get("title", "")).strip()
        if not page_title:
            continue
        title, composer = split_imslp_title(page_title)
        results.append(
            SearchResult(
                page_title=page_title,
                title=title,
                composer=composer,
                snippet=_strip_html(raw_snippet),
                imslp_url=build_imslp_wiki_url(page_title),
            )
        )
    return SearchResponse(query=query, results=results)


class IMSLPClient:
    """Async client for searching IMSLP and fetching work metadata pages."""

    def __init__(self, timeout: float = 25.0) -> None:
        self._timeout = timeout
        self._headers = {
            "User-Agent": DEFAULT_USER_AGENT,
            "Accept-Language": "en-US,en;q=0.9",
        }
        self._cookies = {"imslpdisclaimeraccepted": "yes"}

    async def search_works(self, query: str, limit: int = 20) -> SearchResponse:
        params = {
            "action": "query",
            "list": "search",
            "srsearch": query,
            "srnamespace": "0",
            "srlimit": str(limit),
            "format": "json",
        }
        try:
            async with httpx.AsyncClient(
                headers=self._headers,
                cookies=self._cookies,
                timeout=self._timeout,
                follow_redirects=True,
            ) as client:
                response = await client.get(IMSLP_API_URL, params=params)
                response.raise_for_status()
                payload = response.json()
        except httpx.HTTPError as exc:
            raise IMSLPUpstreamError(f"Failed to query IMSLP search API: {exc}") from exc

        return parse_search_payload(query, payload)

    async def get_work_details(self, page_title: str) -> WorkDetailsResponse:
        validated = validate_page_title(page_title)
        url = build_imslp_wiki_url(validated)
        try:
            async with httpx.AsyncClient(
                headers=self._headers,
                cookies=self._cookies,
                timeout=self._timeout,
                follow_redirects=True,
            ) as client:
                response = await client.get(url)
        except httpx.HTTPError as exc:
            raise IMSLPUpstreamError(f"Failed to fetch IMSLP work page: {exc}") from exc

        if response.status_code == 404:
            raise IMSLPNotFoundError(f"IMSLP work page not found: {validated}")
        if response.status_code >= 400:
            raise IMSLPUpstreamError(
                f"IMSLP returned HTTP {response.status_code} for {validated}"
            )

        return parse_work_html(validated, response.text)
