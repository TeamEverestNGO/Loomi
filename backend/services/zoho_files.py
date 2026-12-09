"""Download Zoho Creator attachments referenced in MCP tool output and extract their text."""
import base64
import hashlib
import os
import re
import threading
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import httpx

DOWNLOAD_DIR = Path(os.getenv("MCP_DOWNLOAD_DIR", "data/mcp_downloads"))
MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_FILES_PER_RESULT = 3
MAX_TEXT_PER_FILE = 8000

# Matches Creator's relative download paths, in plain or JSON-escaped form
_PATH_RE = re.compile(
    r"/api/v2(?:\.1)?/[^\s\"'<>\\)]+?/download\?filepath=[^\s\"'<>\\)&]+"
)

_token = {"value": None, "exp": 0.0}
_lock = threading.Lock()


def _accounts_base() -> str:
    return (os.getenv("ZOHO_ACCOUNTS_BASE") or os.getenv("ZOHO_ACCOUNTS_URL") or "https://accounts.zoho.com").rstrip("/")


def _creator_urls(rel_path: str) -> list[str]:
    base = (os.getenv("ZOHO_CREATOR_BASE") or os.getenv("ZOHO_BASE_URL") or "https://www.zohoapis.com").rstrip("/")
    urls: list[str] = []
    if "zohoapis." in base:
        creator_path = re.sub(r"^/api/v2(\.1)?", r"/creator/v2\1", rel_path)
        urls.append(base + creator_path)
        tld = base.rsplit(".", 1)[-1]
        urls.append(f"https://creator.zoho.{tld}" + rel_path)
    else:
        urls.append(base + rel_path)
    return urls


def _access_token() -> str:
    with _lock:
        if _token["value"] and time.time() < _token["exp"] - 60:
            return _token["value"]
        cid = os.getenv("ZOHO_CLIENT_ID", "").strip()
        csec = os.getenv("ZOHO_CLIENT_SECRET", "").strip()
        rtok = os.getenv("ZOHO_REFRESH_TOKEN", "").strip()
        if not (cid and csec and rtok):
            raise RuntimeError("Missing ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, or ZOHO_REFRESH_TOKEN")
        r = httpx.post(
            f"{_accounts_base()}/oauth/v2/token",
            data={
                "grant_type": "refresh_token",
                "client_id": cid,
                "client_secret": csec,
                "refresh_token": rtok,
            },
            timeout=20,
        )
        r.raise_for_status()
        data = r.json()
        if "access_token" not in data:
            raise RuntimeError(f"Zoho token refresh failed: {data}")
        _token["value"] = data["access_token"]
        _token["exp"] = time.time() + int(data.get("expires_in", 3600))
        return _token["value"]


def _safe_name(path: str) -> str:
    fp = parse_qs(urlparse(path).query).get("filepath", ["file"])[0]
    return re.sub(r"[^A-Za-z0-9._-]", "_", fp)[:150] or "file"


def download_creator_file(rel_path: str) -> Path:
    DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)
    dest = DOWNLOAD_DIR / _safe_name(rel_path)
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    headers = {"Authorization": f"Zoho-oauthtoken {_access_token()}"}
    last_err: Exception | None = None
    for url in _creator_urls(rel_path):
        try:
            with httpx.stream("GET", url, headers=headers, timeout=60, follow_redirects=True) as r:
                r.raise_for_status()
                size = 0
                with open(dest, "wb") as f:
                    for chunk in r.iter_bytes():
                        size += len(chunk)
                        if size > MAX_FILE_BYTES:
                            f.close()
                            dest.unlink(missing_ok=True)
                            raise RuntimeError("File exceeds size limit")
                        f.write(chunk)
                return dest
        except Exception as err:
            dest.unlink(missing_ok=True)
            last_err = err
    raise RuntimeError(str(last_err or "Zoho download failed"))


def extract_text(path: Path) -> str:
    """Use Loomi's Chandra OCR pipeline for PDFs/images, or read plain text files."""
    suffix = path.suffix.lower()
    if suffix in (".pdf", ".png", ".jpg", ".jpeg", ".webp", ".tiff", ".bmp"):
        try:
            from backend.services.attachments import _ocr_visual
            texts, _, _, _ = _ocr_visual([(path.name, path.read_bytes())], "chandra", None)
            extracted = "\n\n".join(t for t in texts.values() if t).strip()
            if extracted:
                return extracted
        except Exception as e:
            return f"[Could not OCR {path.name}: {e}]"
        return "(no text found)"
    if suffix in (".txt", ".csv", ".json", ".md"):
        return path.read_text(errors="replace")
    return f"[Unsupported file type: {suffix}]"


def extract_bytes(raw: bytes, filename: str = "mcp_file.pdf") -> str:
    """Persist bytes to DOWNLOAD_DIR and extract text via Loomi's OCR pipeline."""
    DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(raw).hexdigest()[:12]
    safe = re.sub(r"[^A-Za-z0-9._-]", "_", Path(filename).name)[:100] or "file.pdf"
    dest = DOWNLOAD_DIR / f"{digest}_{safe}"
    if not dest.exists() or dest.stat().st_size == 0:
        dest.write_bytes(raw)
    return extract_text(dest).strip()


def maybe_decode_binary_payload(text: str) -> str | None:
    """Detect raw %PDF- streams or base64 PDF blobs in MCP output and replace with OCR text."""
    stripped = (text or "").lstrip()
    if stripped.startswith("%PDF-"):
        raw = stripped.encode("latin-1", errors="ignore")
        body = extract_bytes(raw, "zoho_download.pdf")
        return f"[PDF binary stream extracted via OCR]\n{body or '(no text found)'}"

    # Base64 PDF magic (%PDF- -> JVBERi0) either standalone or inside a JSON field
    m = re.search(r"JVBERi0[A-Za-z0-9+/=\s]{100,}", stripped)
    if m:
        b64 = re.sub(r"\s+", "", m.group(0))
        try:
            raw = base64.b64decode(b64, validate=False)
            if raw.startswith(b"%PDF-"):
                body = extract_bytes(raw, "zoho_download.pdf")
                return f"[PDF payload extracted via OCR]\n{body or '(no text found)'}"
        except Exception:
            pass
    return None


def enrich_with_attachments(text: str) -> str:
    """Find Creator download paths or binary PDFs in a tool result; return extracted file contents."""
    decoded = maybe_decode_binary_payload(text)
    if decoded:
        return decoded

    paths = list(dict.fromkeys(_PATH_RE.findall(text.replace("\\/", "/"))))[:MAX_FILES_PER_RESULT]
    if not paths:
        return text
    blocks = []
    for p in paths:
        name = _safe_name(p)
        try:
            local = download_creator_file(p)
            body = extract_text(local).strip()
            if len(body) > MAX_TEXT_PER_FILE:
                body = body[:MAX_TEXT_PER_FILE] + "\n...[truncated]"
            blocks.append(f"[Attachment downloaded and extracted: {name}]\n{body or '(no text found)'}")
        except Exception as e:
            from backend.db.logs import log_error
            log_error("zoho_mcp", str(e), filename=name, model="chandra", status_code=500)
            blocks.append(f"[Attachment {name} could not be downloaded: {e}]")
    # Put extracted attachment text first so truncation never drops it behind large JSON records.
    return "\n\n".join(blocks) + "\n\n" + text
