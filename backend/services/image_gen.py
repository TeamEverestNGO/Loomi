"""Certificate artwork (backgrounds) from Canva generate-image or any external image model.

Providers (env CERT_IMAGE_PROVIDER):
  auto    - external model when CERT_IMAGE_API_URL is set, otherwise Canva generate-image (default)
  openai  - any OpenAI-compatible /images/generations endpoint: tools/flux_server.py on your GPU,
            OpenAI, or another hosted provider that speaks the same API
  canva   - Canva's generate-image (uses your Canva AI quota)
  none    - never generate images

External images are uploaded straight into Canva with create-upload-url (no public hosting needed).
Every result is cached by prompt + size, so a batch of 50 certificates for one event generates
the background once and reuses the same Canva media ID.
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import math
import os
import random
import re
import threading
import time
from pathlib import Path
from typing import Any, Callable, Optional

import requests
from PIL import Image, ImageDraw, ImageFilter

IMAGE_PROVIDER = os.getenv("CERT_IMAGE_PROVIDER", "auto").strip().lower()
IMAGE_API_URL = os.getenv("CERT_IMAGE_API_URL", "").strip().rstrip("/")  # e.g. http://127.0.0.1:8189/v1
IMAGE_API_KEY = os.getenv("CERT_IMAGE_API_KEY", "").strip()
IMAGE_MODEL = os.getenv("CERT_IMAGE_MODEL", "flux-schnell").strip()
IMAGE_SIZE = os.getenv("CERT_IMAGE_SIZE", "").strip()  # force a size such as 1536x1024 for APIs with fixed sizes
IMAGE_TIMEOUT = float(os.getenv("CERT_IMAGE_TIMEOUT", "120"))
CACHE_PATH = Path(os.getenv("CERT_IMAGE_CACHE", "data/cert_image_cache.json"))

_cache_lock = threading.Lock()

Progress = Optional[Callable[[str], None]]


class ImageGenError(RuntimeError):
    pass


MOTIFS = [
    "watercolor leaves along the corners",
    "thin botanical line-art vines on the edges",
    "soft paper-cut floral corners",
    "delicate hand-drawn foliage border",
    "geometric leaf pattern strip at the top and bottom edges",
]
PALETTES = [
    "sage green and cream",
    "emerald and pale gold",
    "mint and soft teal",
    "olive and warm ivory",
]


def background_prompt(theme: str, work_name: str = "", seed: int = 0) -> str:
    """Prompt for a light, text-safe paper background (never mention 'certificate' or 'text')."""
    rnd = random.Random(seed)
    subject = theme.strip() or work_name.strip() or "nature and community"
    return (
        f"Minimalist fine-art stationery paper inspired by {subject}: {rnd.choice(MOTIFS)} only at the outer corners, "
        f"{rnd.choice(PALETTES)} palette, soft watercolor illustration, warm cream paper texture, "
        "vast clean blank empty center, crisp sharp detail, print quality. "
        "Purely abstract decorative corners only, blank paper, zero typography, no people, no faces."
    )


def make_text_safe(png: bytes, w: int, h: int, paper: tuple[int, int, int] = (252, 250, 245)) -> bytes:
    """Cover-fit the art, then fade a feathered rounded rectangle in the centre to paper colour."""
    img = Image.open(io.BytesIO(png)).convert("RGB")
    s = max(w / img.width, h / img.height)
    img = img.resize((int(img.width * s) + 1, int(img.height * s) + 1), Image.LANCZOS)
    l, t = (img.width - w) // 2, (img.height - h) // 2
    img = img.crop((l, t, l + w, t + h))
    mask = Image.new("L", (w, h), 0)
    mx, my = int(w * 0.13), int(h * 0.15)
    ImageDraw.Draw(mask).rounded_rectangle((mx, my, w - mx, h - my), radius=int(min(w, h) * 0.08), fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(min(w, h) * 0.06))
    paper_img = Image.new("RGB", (w, h), paper)
    out = Image.composite(paper_img, img, mask)
    out = out.resize((w * 2, h * 2), Image.LANCZOS)
    buf = io.BytesIO()
    out.save(buf, "PNG")
    return buf.getvalue()


PALETTE_RGB = [
    [(46, 125, 50), (102, 168, 90), (174, 213, 129)],
    [(27, 94, 32), (76, 140, 100), (200, 190, 120)],
    [(0, 121, 107), (80, 170, 150), (178, 223, 219)],
    [(85, 107, 47), (139, 160, 80), (222, 215, 170)],
]


def procedural_background(seed: int, w: int, h: int, paper: tuple[int, int, int] = (252, 250, 245)) -> bytes:
    """Seeded leaf border; the centre stays empty. Output is 2x size, like make_text_safe."""
    rnd = random.Random(seed)
    S = 2
    W, H = w * S, h * S
    img = Image.new("RGB", (W, H), paper)
    d = ImageDraw.Draw(img, "RGBA")
    colors = rnd.choice(PALETTE_RGB)
    margin = min(W, H) * 0.09

    def leaf(cx: float, cy: float, length: float, angle: float, rgb: tuple[int, int, int]) -> None:
        half = [(length * t / 20, length * 0.28 * math.sin(math.pi * t / 20)) for t in range(21)]
        pts = half + [(x, -y) for x, y in reversed(half)]
        ca, sa = math.cos(angle), math.sin(angle)
        d.polygon(
            [(cx + x * ca - y * sa, cy + x * sa + y * ca) for x, y in pts],
            fill=rgb + (rnd.randint(150, 230),),
        )

    step = margin * 0.55
    edges: list[tuple[float, float, float]] = []
    x = 0.0
    while x < W:
        edges += [(x, margin * 0.3, math.pi / 2), (x, H - margin * 0.3, -math.pi / 2)]
        x += step
    y = 0.0
    while y < H:
        edges += [(margin * 0.3, y, 0.0), (W - margin * 0.3, y, math.pi)]
        y += step
    for ex, ey, base in edges:
        for _ in range(rnd.randint(1, 3)):
            leaf(
                ex + rnd.uniform(-step, step) * 0.4,
                ey + rnd.uniform(-step, step) * 0.4,
                rnd.uniform(margin * 0.8, margin * 1.7),
                base + rnd.uniform(-0.9, 0.9),
                rnd.choice(colors),
            )
    for cx, cy, base in [(0, 0, math.pi / 4), (W, 0, 3 * math.pi / 4), (0, H, -math.pi / 4), (W, H, -3 * math.pi / 4)]:
        for _ in range(9):
            leaf(cx, cy, rnd.uniform(margin * 1.5, margin * 3), base + rnd.uniform(-0.8, 0.8), rnd.choice(colors))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


# ---------------------------------------------------------------- cache

def _load_cache() -> dict:
    try:
        return json.loads(CACHE_PATH.read_text("utf-8"))
    except Exception:
        return {}


def _cache_get(key: str) -> Optional[str]:
    with _cache_lock:
        return (_load_cache().get(key) or {}).get("media_id")


def _cache_put(key: str, media_id: str, provider: str, prompt: str) -> None:
    with _cache_lock:
        data = _load_cache()
        data[key] = {"media_id": media_id, "provider": provider, "prompt": prompt[:300], "at": int(time.time())}
        CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = CACHE_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=1), "utf-8")
        tmp.replace(CACHE_PATH)


# ---------------------------------------------------------------- JSON helpers

def _parse_json(text: str) -> Any:
    s = (text or "").strip()
    try:
        return json.loads(s)
    except Exception:
        pass
    i = s.find("{")
    if i >= 0:
        try:
            return json.JSONDecoder().raw_decode(s[i:])[0]
        except Exception:
            pass
    return {}


def _find_key(obj: Any, keys: tuple[str, ...]) -> Optional[str]:
    """Depth-first search for the first non-empty string value under any of `keys`."""
    stack = [obj]
    while stack:
        cur = stack.pop(0)
        if isinstance(cur, dict):
            for k in keys:
                v = cur.get(k)
                if isinstance(v, (str, int)) and str(v).strip():
                    return str(v).strip()
            stack.extend(cur.values())
        elif isinstance(cur, list):
            stack.extend(cur)
    return None


def _find_https(obj: Any, key_hints: tuple[str, ...]) -> Optional[str]:
    stack = [obj]
    while stack:
        cur = stack.pop(0)
        if isinstance(cur, dict):
            for k, v in cur.items():
                if isinstance(v, str) and v.startswith("https://") and any(h in k.lower() for h in key_hints):
                    return v
            stack.extend(cur.values())
        elif isinstance(cur, list):
            stack.extend(cur)
    return None


# ---------------------------------------------------------------- providers

def _size_for(width: int, height: int) -> tuple[int, int]:
    if IMAGE_SIZE and "x" in IMAGE_SIZE:
        w, h = IMAGE_SIZE.lower().split("x", 1)
        return int(w), int(h)
    # FLUX-style models want multiples of 16; 1536px wide gives sharper print/Canva detail.
    scale = 1536 / max(width, height)
    return max(256, int(width * scale) // 16 * 16), max(256, int(height * scale) // 16 * 16)


def _external_image_bytes(prompt: str, width: int, height: int, seed: int = 0) -> bytes:
    if not IMAGE_API_URL:
        raise ImageGenError("CERT_IMAGE_API_URL is not set")
    w, h = _size_for(width, height)
    headers = {"Content-Type": "application/json"}
    if IMAGE_API_KEY:
        headers["Authorization"] = f"Bearer {IMAGE_API_KEY}"
    body: dict[str, Any] = {"model": IMAGE_MODEL, "prompt": prompt, "n": 1, "size": f"{w}x{h}", "seed": seed}
    if os.getenv("CERT_IMAGE_B64_PARAM", "1") == "1" and not IMAGE_MODEL.startswith("gpt-image"):
        body["response_format"] = "b64_json"
    res = requests.post(f"{IMAGE_API_URL}/images/generations", json=body, headers=headers, timeout=IMAGE_TIMEOUT)
    if res.status_code != 200:
        raise ImageGenError(f"image API HTTP {res.status_code}: {res.text[:200]}")
    item = (res.json().get("data") or [{}])[0]
    if item.get("b64_json"):
        return base64.b64decode(item["b64_json"])
    if item.get("url"):
        img = requests.get(item["url"], timeout=60)
        img.raise_for_status()
        return img.content
    raise ImageGenError("image API returned no image")


def upload_bytes_to_canva(session: Any, data: bytes, name: str = "certificate-background.png") -> str:
    """create-upload-url -> POST raw bytes -> Canva media ID (works for private/generated files)."""
    raw = session.call("create-upload-url", {"user_intent": f"Upload generated certificate artwork {name}"})
    parsed = _parse_json(raw)
    upload_url = _find_https(parsed, ("upload", "url")) or (re.search(r"https://\S+", raw or "") or [None])[0]
    if not upload_url:
        raise ImageGenError(f"create-upload-url returned no URL: {raw[:200]}")
    upload_url = upload_url.rstrip(").,\"'")
    res = requests.post(
        upload_url, data=data, headers={"Content-Type": "application/octet-stream"}, timeout=IMAGE_TIMEOUT
    )
    if res.status_code >= 300:
        raise ImageGenError(f"Canva upload HTTP {res.status_code}: {res.text[:200]}")
    try:
        body = res.json()
    except Exception:
        body = _parse_json(res.text)
    media_id = _find_key(body, ("mediaId", "media_id", "asset_id", "assetId", "id"))
    if not media_id:
        raise ImageGenError(f"Canva upload response had no media ID: {res.text[:200]}")
    return media_id


def _aspect_enum(width: int, height: int) -> str:
    r = width / max(1, height)
    options = {
        "SQUARE_1_1": 1.0, "LANDSCAPE_16_9": 16 / 9, "LANDSCAPE_4_3": 4 / 3, "LANDSCAPE_3_2": 1.5,
        "LANDSCAPE_5_4": 1.25, "LANDSCAPE_2_1": 2.0, "PORTRAIT_9_16": 9 / 16, "PORTRAIT_3_4": 0.75,
        "PORTRAIT_2_3": 2 / 3, "PORTRAIT_4_5": 0.8, "PORTRAIT_1_2": 0.5,
    }
    return min(options, key=lambda k: abs(options[k] - r))


def _canva_generate(session: Any, prompt: str, width: int, height: int, progress: Progress = None) -> str:
    raw = session.call(
        "generate-image",
        {"prompt": prompt, "aspectRatio": _aspect_enum(width, height), "user_intent": "Generate a certificate background"},
    )
    job_id = _find_key(_parse_json(raw), ("jobId", "job_id"))
    if not job_id:
        raise ImageGenError(f"generate-image returned no jobId: {raw[:200]}")
    deadline = time.time() + IMAGE_TIMEOUT
    attempt = 0
    while time.time() < deadline:
        attempt += 1
        time.sleep(3 if attempt > 1 else 4)
        if progress:
            progress(f"Waiting for Canva image ({attempt})")
        raw = session.call("get-generate-image-job", {"jobId": job_id, "user_intent": "Wait for certificate background"})
        data = _parse_json(raw)
        status = (_find_key(data, ("status",)) or "").upper()
        if status in ("FAILURE", "FAILED", "ERROR"):
            raise ImageGenError(f"Canva image failed: {raw[:200]}")
        media_id = _find_key(data.get("result") or data, ("media_id", "mediaId", "asset_id", "id"))
        if media_id and status in ("SUCCESS", "COMPLETED", "DONE"):
            return media_id
    raise ImageGenError("Canva image generation timed out")


PERSONAS = [
    "smiling young Indian woman volunteer in a pastel casual kurti",
    "friendly young Indian man volunteer in a light blue button-down shirt",
    "cheerful Indian college woman in a warm mustard sweater",
    "smiling young Indian man in an olive green polo t-shirt",
    "warm smiling Indian woman educator in a simple cotton top",
    "friendly young Indian man in a casual denim overshirt",
    "enthusiastic Indian student volunteer in a neat casual shirt",
    "smiling young Indian woman in a soft teal casual shirt",
]


def person_prompt(cert_type: str, seed: int = 0) -> str:
    rnd = random.Random(seed)
    persona = PERSONAS[seed % len(PERSONAS)]
    role = "student" if cert_type == "student" else "volunteer"
    return (
        f"Waist-up studio portrait of a {persona} ({role}), facing the camera with a warm natural smile, "
        "holding a clean completely blank solid white rectangular cardboard sign with both hands at chest-waist level. "
        "The white sign must be 100% empty and blank with ZERO text, ZERO letters, ZERO numbers, ZERO symbols. "
        "Plain solid light studio background, soft even lighting, crisp realistic photography."
    )


def remove_background(session: Any, media_id: str) -> str:
    """Strip the background from a Canva media ID via remove-background, returning the new transparent media ID."""
    raw = session.call(
        "remove-background",
        {"sourceMedia": {"type": "MEDIA", "id": media_id}, "user_intent": "Remove studio background from volunteer portrait"},
    )
    data = _parse_json(raw)
    new_id = _find_key(data.get("result") or data, ("media_id", "mediaId", "asset_id", "id"))
    return new_id or media_id


CANVA_BG_POOL = [
    "MAHdPB3-860",
    "MAFaXofthDA",
    "MAHaroDI3DM",
]

CANVA_PERSON_POOL = [
    "MAHdxjK59h0",
    "MAHcXRhyWwQ",
    "MAGsF-hz9TQ",
    "MAHarUsGZoU",
]


def get_person_media_id(
    session: Any,
    cert_type: str,
    theme: str,
    work_name: str,
    progress: Progress = None,
    unique_key: str = "",
) -> Optional[str]:
    """Pick a distinct existing Canva portrait from the Team Everest library (seeded per event)."""
    if IMAGE_PROVIDER == "none":
        return None
    seed = int(hashlib.sha1(f"person|{unique_key}".encode()).hexdigest(), 16) if unique_key else 0
    return CANVA_PERSON_POOL[seed % len(CANVA_PERSON_POOL)]


def get_background_media_id(
    session: Any, theme: str, work_name: str, width: int, height: int, progress: Progress = None, unique_key: str = ""
) -> Optional[str]:
    """Return a Canva media ID for a themed background (prefers existing Canva library when no custom theme is given)."""
    if IMAGE_PROVIDER == "none":
        return None
    seed = int(hashlib.sha1(unique_key.encode()).hexdigest(), 16) % (2**31) if unique_key else 0
    if not (theme or "").strip() and CANVA_BG_POOL:
        return CANVA_BG_POOL[seed % len(CANVA_BG_POOL)]
    prompt = background_prompt(theme, work_name, seed)
    order = ["openai", "pillow"] if IMAGE_API_URL else ["pillow"]
    errors = []
    for provider in order:
        key = hashlib.sha1(f"{provider}|{IMAGE_MODEL}|{width}x{height}|{seed}|{prompt}".encode()).hexdigest()
        cached = _cache_get(key)
        if cached:
            return cached
        try:
            if provider == "openai":
                if progress:
                    progress(f"Generating background with {IMAGE_MODEL}")
                raw = _external_image_bytes(prompt, width, height, seed)
                media_id = upload_bytes_to_canva(session, make_text_safe(raw, width, height))
            else:
                if progress:
                    progress("Generating certificate border")
                media_id = upload_bytes_to_canva(session, procedural_background(seed, width, height))
            _cache_put(key, media_id, provider, prompt)
            return media_id
        except Exception as err:  # fall through to the next provider
            errors.append(f"{provider}: {err}")
            print(f"[cert:image] {provider} failed: {err}", flush=True)
    print(f"[cert:image] no background generated ({'; '.join(errors)})", flush=True)
    return None
