"""Chat image generation using Z-Image-Turbo, saved to ~/te-pictures/pictures.db (kind='chat')."""
from __future__ import annotations

import fcntl
import json
import os
import random
import re
import signal
import sqlite3
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Optional

from backend.services.picture_service import DIR, PYTHON, STOP_GB, free_gb, unload_text_model
from backend.services.progress import emit_progress

START_GB = 55.0
MAX_SECONDS = int(os.getenv("CHAT_IMAGE_SECONDS", "300"))

_IMAGE_INTENT_RE = re.compile(
    r"^\s*(?:please\s+)?(?:can you\s+)?(?:generate|create|make|draw|paint|design|render)\s+"
    r"(?:an?\s+|some\s+|me\s+an?\s+)?(?:image|picture|photo|illustration|artwork|poster|banner|logo|wallpaper)\b",
    re.I,
)
_STRIP_PREFIX_RE = re.compile(
    r"^\s*(?:please\s+)?(?:can you\s+)?(?:generate|create|make|draw|paint|design|render)\s+"
    r"(?:an?\s+|some\s+|me\s+an?\s+)?(?:image|picture|photo|illustration|artwork|poster|banner|logo|wallpaper)\s*(?:of|for|about|showing|with)?\s*",
    re.I,
)
_BG_SWAP_RE = re.compile(
    r"\b(background|backdrop|keep\s+(?:the\s+)?(?:exact\s+)?(?:same\s+)?face|same\s+face|replace\s+bg|courtyard|studio\s+backdrop)\b",
    re.I,
)


def is_image_gen_request(prompt: str) -> bool:
    return bool(_IMAGE_INTENT_RE.search(prompt or ""))


@contextmanager
def _db():
    DIR.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(str(DIR / "pictures.db"), timeout=10)
    c.row_factory = sqlite3.Row
    try:
        c.execute(
            "CREATE TABLE IF NOT EXISTS pictures (id INTEGER PRIMARY KEY, made REAL, event TEXT, kind TEXT, who TEXT, words TEXT, "
            "asset TEXT, w INTEGER, h INTEGER, file TEXT, design TEXT DEFAULT '', status TEXT DEFAULT 'approved', used REAL DEFAULT 0)"
        )
        with c:
            yield c
    finally:
        c.close()


LAYOUT_SIZES = {
    "square": (1024, 1024),
    "mobile": (768, 1344),
    "portrait": (896, 1152),
    "landscape": (1344, 896),
}


def _pick_size(prompt: str, layout: Optional[str] = None) -> tuple[int, int]:
    if layout and layout.strip().lower() in LAYOUT_SIZES:
        return LAYOUT_SIZES[layout.strip().lower()]
    low = (prompt or "").lower()
    if any(w in low for w in ("landscape", "wide", "banner", "wallpaper", "16:9")):
        return 1344, 896
    if any(w in low for w in ("mobile", "phone", "9:16")):
        return 768, 1344
    if any(w in low for w in ("portrait", "vertical", "poster", "tall")):
        return 896, 1152
    return 1024, 1024


def handle_message(
    user_prompt: str,
    progress_id: Optional[str] = None,
    layout: Optional[str] = None,
    input_image_bytes: Optional[bytes] = None,
    strength: float = 0.45,
) -> tuple[str, list[dict]]:
    worker = DIR / "make_chat_image.py"
    if not worker.exists() or not Path(PYTHON).exists():
        raise RuntimeError("Local image generator is not set up in ~/te-pictures")

    clean_prompt = _STRIP_PREFIX_RE.sub("", (user_prompt or "").strip()).strip() or (user_prompt or "").strip() or "enhance image"
    is_edit = bool(input_image_bytes)
    width, height = _pick_size(user_prompt, layout=layout)

    emit_progress(progress_id, {"primary": "Preparing GPU memory", "secondary": "Z-Image Turbo", "kind": "run"})

    with open(DIR / "job.lock", "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError("Another image generation job is already running. Please try again in a moment.") from None

        # Always unload Ollama before loading Z-Image-Turbo so GPU memory isn't shared.
        unload_text_model()
        end = time.time() + 30
        while free_gb() < START_GB and time.time() < end:
            time.sleep(1)
        if free_gb() < START_GB:
            raise RuntimeError(f"Only {free_gb():.0f} GB memory is free ({START_GB:.0f} GB needed for image generation).")

        out_dir = DIR / "chat" / time.strftime("%Y%m%d-%H%M%S")
        out_dir.mkdir(parents=True, exist_ok=True)
        out_file = out_dir / "image.png"
        job_file = out_dir / "job.json"
        job_payload: dict = {
            "prompt": clean_prompt,
            "out": str(out_file),
            "width": width,
            "height": height,
            "seed": random.randrange(1, 10**6),
        }
        if is_edit:
            input_file = out_dir / "input.png"
            input_file.write_bytes(input_image_bytes)
            job_payload["input_image"] = str(input_file)
            job_payload["mode"] = "bg_swap" if _BG_SWAP_RE.search(user_prompt or "") else "img2img"
            job_payload["strength"] = strength
        job_file.write_text(json.dumps(job_payload), "utf-8")

        emit_progress(
            progress_id,
            {"primary": "Editing image" if is_edit else "Generating image", "secondary": clean_prompt[:60], "kind": "edit"},
        )
        started = time.time()
        with open(out_dir / "log.txt", "w") as log:
            proc = subprocess.Popen(
                [PYTHON, str(worker), str(job_file)],
                stdout=log,
                stderr=subprocess.STDOUT,
                start_new_session=True,
                cwd=str(DIR),
            )
            why = ""
            try:
                while proc.poll() is None:
                    if free_gb() < STOP_GB:
                        why = "memory got low"
                    elif time.time() - started > MAX_SECONDS:
                        why = f"timed out after {MAX_SECONDS}s"
                    if why:
                        break
                    time.sleep(0.5)
            finally:
                if proc.poll() is None:
                    os.killpg(proc.pid, signal.SIGKILL)
                    proc.wait()

        if why:
            raise RuntimeError(f"Image generation stopped: {why}")
        if proc.returncode or not out_file.exists():
            raise RuntimeError(f"Image generation failed (see {out_dir / 'log.txt'})")

    from PIL import Image
    with Image.open(out_file) as im:
        w, h = im.size

    with _db() as c:
        pic_id = c.execute(
            "INSERT INTO pictures (made, event, kind, who, words, asset, w, h, file, design, status, used) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (time.time(), clean_prompt[:140], "chat", "", json.dumps(["chat"]), "", w, h, str(out_file), "", "approved", 0.0),
        ).lastrowid

    img_url = f"/api/pictures/{pic_id}/image"
    short_desc = clean_prompt[:100].rstrip(".")
    reply = (
        f"![{clean_prompt[:80]}]({img_url})\n\n"
        f"Here’s your {'edited ' if is_edit else ''}image based on “{short_desc}”. It’s also saved in your **Image Library**—let me know if you’d like any tweaks or another version!"
    )
    sources = [{
        "title": "Z-Image Turbo · Image Library",
        "tool": "local-image-gen",
        "action": "Image generated",
        "detail": clean_prompt[:120],
        "kind": "edit",
    }]
    return reply, sources
