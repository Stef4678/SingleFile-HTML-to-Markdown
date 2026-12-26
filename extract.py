#!/usr/bin/env python3
"""Extract a clean Markdown article from a SingleFile HTML archive.

Usage:
    python extract.py <path-to-html-file> [mode]

``mode`` is one of ``balanced`` (default), ``precision`` or ``recall`` and
maps to Trafilatura's ``favor_precision`` / ``favor_recall`` flags.

Always prints exactly one JSON object to stdout:
    {"status": "ok", "title": ..., "date": ..., "author": ...,
     "sitename": ..., "source_url": ..., "tags": [...], "content": ...}
or, on failure:
    {"status": "error", "error_message": "...", ...}
"""

import json
import re
import sys
from datetime import date, datetime

SINGLEFILE_URL_RE = re.compile(r"url:\s*(\S+)", re.IGNORECASE)
SINGLEFILE_DATE_RE = re.compile(r"saved date:\s*([^\r\n>]+?)\s*(?:-->|\r?$)", re.IGNORECASE | re.MULTILINE)


def _emit(payload):
    print(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def _error_result(message, extra=None):
    result = {
        "status": "error",
        "title": "",
        "date": "",
        "author": "",
        "sitename": "",
        "source_url": "",
        "tags": [],
        "content": "",
        "error_message": message,
    }
    if extra:
        result.update(extra)
    return result


def _get(obj, *names, default=""):
    for name in names:
        try:
            value = getattr(obj, name, None)
        except Exception:
            value = None
        if value:
            return value
    return default


def _norm_date(value):
    """Best-effort normalization to YYYY-MM-DD; returns '' if unknown."""
    if not value:
        return ""
    text = str(value).strip()
    if not text:
        return ""

    parsed = _try_parse(text) or _try_parse(_strip_date_suffix(text))
    if parsed is None:
        return ""
    return parsed.isoformat()


def _strip_date_suffix(text):
    # "Mon, 01 Jan 2024 12:00:00 +0000" / ISO strings: keep the date-ish head.
    match = re.match(r"^(\d{4}-\d{2}-\d{2})", text)
    if match:
        return match.group(1)
    return text


def _try_parse(text):
    if not text:
        return None
    candidates = [
        text,
        text.replace("Z", "+00:00"),
        re.sub(r"\s+", " ", text).strip(),
        re.sub(r"[/\\.]", "-", text),
        re.sub(r"\s+", " ", text.replace(",", " ")).strip(),
        re.sub(r"\s*\([^)]*\)\s*$", "", text).strip(),
        re.sub(r"\s+", " ", re.sub(r"\s*\([^)]*\)\s*$", "", text)).strip(),
        re.sub(r"\s*\([^)]*\)\s*$", "", text).replace("GMT", "+0000").strip(),
        re.sub(r"\b(GMT|UTC)\b", "", re.sub(r"\s*\([^)]*\)\s*$", "", text)).strip(),
    ]
    formats = [
        "%Y-%m-%d",
        "%Y/%m/%d",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%dT%H:%M:%S%z",
        "%d %b %Y",
        "%d %B %Y",
        "%b %d, %Y",
        "%B %d, %Y",
        "%d/%m/%Y",
        "%m/%d/%Y",
        "%Y-%m-%d %H:%M",
        "%a, %d %b %Y %H:%M:%S %z",
        "%a, %d %b %Y %H:%M:%S",
        "%a %b %d %Y %H:%M:%S %z",
        "%a %b %d %Y %H:%M:%S",
        "%a %b %d %Y",
        "%a, %b %d, %Y %H:%M:%S %z",
    ]
    seen = set()
    for candidate in candidates:
        if not candidate or candidate in seen:
            continue
        seen.add(candidate)
        for fmt in formats:
            try:
                return datetime.strptime(candidate, fmt).date()
            except (ValueError, TypeError):
                continue
        try:
            return datetime.fromisoformat(candidate).date()
        except (ValueError, TypeError):
            pass
        try:
            return date.fromisoformat(candidate[:10])
        except (ValueError, TypeError):
            pass
    return None


def _find_singlefile_header(html_head):
    """Return (source_url, saved_date_raw) from the SingleFile top comment."""
    source_url = ""
    saved_date = ""

    comment_match = re.search(r"<!--(.*?)-->", html_head, re.DOTALL)
    block = comment_match.group(1) if comment_match else html_head[:8000]

    url_match = SINGLEFILE_URL_RE.search(block)
    if url_match:
        source_url = url_match.group(1).strip().strip('"').strip("'")

    date_match = SINGLEFILE_DATE_RE.search(block)
    if date_match:
        saved_date = date_match.group(1).strip()

    return source_url, saved_date


def _clean_tags(values):
    if not values:
        return []
    if isinstance(values, str):
        parts = re.split(r"[,;|]", values)
    else:
        parts = []
        try:
            iterator = iter(values)
        except TypeError:
            return []
        for item in iterator:
            parts.append(str(item))
    cleaned = []
    seen = set()
    for part in parts:
        tag = part.strip()
        if tag and tag.lower() not in seen:
            seen.add(tag.lower())
            cleaned.append(tag)
    return cleaned


def extract_article(html_path, mode="balanced"):
    with open(html_path, "r", encoding="utf-8", errors="replace") as handle:
        html_content = handle.read()

    sf_url, sf_saved_date = _find_singlefile_header(html_content[:12000])

    try:
        import trafilatura
    except ImportError:
        raise RuntimeError(
            "trafilatura is not installed. Run: pip install trafilatura"
        )

    metadata = trafilatura.extract_metadata(html_content)

    favor_precision = mode == "precision"
    favor_recall = mode == "recall"

    content = trafilatura.extract(
        html_content,
        output_format="markdown",
        include_links=True,
        include_images=False,
        include_tables=True,
        include_formatting=True,
        favor_precision=favor_precision,
        favor_recall=favor_recall,
    )

    # Recall fallback: some long/complex pages need permissive extraction.
    if not content:
        content = trafilatura.extract(
            html_content,
            output_format="markdown",
            include_links=True,
            include_images=False,
            include_tables=True,
            include_formatting=True,
            favor_recall=True,
        )

    title = _get(metadata, "title") or ""
    author = _get(metadata, "author") or ""
    sitename = _get(metadata, "sitename", "site_name") or ""
    source_url = _get(metadata, "url") or sf_url or ""
    raw_date = _get(metadata, "date", "publication_date") or sf_saved_date or ""
    date_value = _norm_date(raw_date) or _norm_date(sf_saved_date)

    categories = _get(metadata, "categories", default=[]) or []
    meta_tags = _get(metadata, "tags", default=[]) or []
    tags = _clean_tags(categories) + [t for t in _clean_tags(meta_tags) if t not in categories]

    return {
        "status": "ok" if content else "error",
        "title": str(title).strip(),
        "date": date_value,
        "author": str(author).strip(),
        "sitename": str(sitename).strip(),
        "source_url": str(source_url).strip(),
        "tags": tags,
        "content": (content or "").strip(),
        "error_message": "" if content else "Trafilatura returned no article content for this file.",
    }


def main(argv):
    try:
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    except Exception:
        pass

    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass

    if len(argv) < 2:
        _emit(_error_result("Usage: python extract.py <path-to-html-file> [mode]"))
        return 2

    html_path = argv[1]
    mode = argv[2].strip().lower() if len(argv) > 2 else "balanced"
    if mode not in {"balanced", "precision", "recall"}:
        mode = "balanced"

    try:
        result = extract_article(html_path, mode)
    except FileNotFoundError:
        _emit(_error_result("Input file not found: %s" % html_path))
        return 1
    except Exception as exc:  # keep stdout valid JSON for the Node bridge
        _emit(_error_result("%s: %s" % (type(exc).__name__, exc)))
        return 1

    _emit(result)
    return 0 if result.get("status") == "ok" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
