"""View-only Certificate Pictures gallery API (/api/pictures/*)."""
import json
import os
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

import db
from backend.deps import require_admin, require_user
from backend.services.progress import finish_progress, get_progress

router = APIRouter(prefix="/api/pictures", tags=["pictures"])

PICTURE_DIR = Path(os.getenv("CERT_PICTURE_DIR") or Path.home() / "te-pictures").resolve()
DB_PATH = PICTURE_DIR / "pictures.db"

_ALLOWED_STATUSES = {"pending", "approved", "rejected"}
_ALLOWED_KINDS = {"person", "back", "chat"}


@contextmanager
def _pictures_db():
    if not DB_PATH.exists():
        yield None
        return
    conn = sqlite3.connect(str(DB_PATH), timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def _safe_image_path(raw_file: Optional[str]) -> Optional[Path]:
    if not raw_file:
        return None
    try:
        resolved = Path(raw_file).resolve()
        if not resolved.is_relative_to(PICTURE_DIR):
            return None
        if not resolved.is_file():
            return None
        return resolved
    except Exception:
        return None


def _serialize_row(row: sqlite3.Row) -> dict:
    try:
        words = json.loads(row["words"] or "[]")
        if not isinstance(words, list):
            words = []
    except Exception:
        words = []
    design = (row["design"] or "").strip()
    return {
        "id": row["id"],
        "made": row["made"],
        "event": row["event"] or "",
        "kind": row["kind"] or "",
        "who": row["who"] or "",
        "words": words,
        "asset": row["asset"] or "",
        "w": row["w"] or 0,
        "h": row["h"] or 0,
        "design": design,
        "design_url": f"https://www.canva.com/design/{design}/edit" if design else "",
        "status": row["status"] or "pending",
        "used": row["used"] or 0,
        "has_image": _safe_image_path(row["file"]) is not None,
    }


@router.get("")
def list_pictures(
    status: Optional[str] = Query(None),
    kind: Optional[str] = Query(None),
    user_and_key=Depends(require_user),
):
    """List generated certificate pictures (person and back only), newest first."""
    if status and status not in _ALLOWED_STATUSES:
        raise HTTPException(status_code=400, detail="Invalid status filter")
    if kind and kind not in _ALLOWED_KINDS:
        raise HTTPException(status_code=400, detail="Invalid kind filter")

    clauses = ["kind IN ('person', 'back', 'chat')"]
    params: list[str] = []
    if status:
        clauses.append("status = ?")
        params.append(status)
    if kind:
        clauses.append("kind = ?")
        params.append(kind)

    with _pictures_db() as conn:
        if conn is None:
            return {"pictures": []}
        table_exists = conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='pictures'"
        ).fetchone()
        if not table_exists:
            return {"pictures": []}
        sql = f"SELECT * FROM pictures WHERE {' AND '.join(clauses)} ORDER BY made DESC, id DESC"
        rows = conn.execute(sql, params).fetchall()
        return {"pictures": [_serialize_row(r) for r in rows]}


@router.get("/{pic_id}/image")
def get_picture_image(pic_id: int, user_and_key=Depends(require_user)):
    """Serve a picture's image file by picture ID only, verified inside ~/te-pictures."""
    with _pictures_db() as conn:
        if conn is None:
            raise HTTPException(status_code=404, detail="Picture not found")
        row = conn.execute(
            "SELECT file, kind FROM pictures WHERE id = ? AND kind IN ('person', 'back', 'chat')",
            (pic_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Picture not found")
        safe_path = _safe_image_path(row["file"])
        if not safe_path:
            raise HTTPException(status_code=404, detail="Image file not found")
        return FileResponse(str(safe_path), media_type="image/png")


@router.post("/{pic_id}/reject")
def reject_picture(pic_id: int, user_and_key=Depends(require_admin)):
    """Admin-only: mark a picture as 'rejected' ('Do not use again') without deleting files or rows."""
    with _pictures_db() as conn:
        if conn is None:
            raise HTTPException(status_code=404, detail="Picture not found")
        row = conn.execute(
            "SELECT id, status FROM pictures WHERE id = ? AND kind IN ('person', 'back', 'chat')",
            (pic_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Picture not found")
        conn.execute("UPDATE pictures SET status = 'rejected' WHERE id = ?", (pic_id,))
        return {"ok": True, "id": pic_id, "status": "rejected"}


@router.post("/edit")
async def edit_uploaded_image(
    image: UploadFile = File(...),
    prompt: str = Form(""),
    layout: Optional[str] = Form(None),
    strength: float = Form(0.65),
    extraction_id: Optional[int] = Form(None),
    progress_id: Optional[str] = Form(None),
    user_and_key=Depends(require_user),
):
    """Edit an uploaded image with Z-Image-Turbo img2img and save the result to Image Library."""
    user, key = user_and_key
    clean_prompt = (prompt or "").strip()
    if not clean_prompt:
        raise HTTPException(status_code=400, detail="Please describe how you want to edit the image.")
    img_bytes = await image.read()
    if not img_bytes:
        raise HTTPException(status_code=400, detail="Empty image upload.")

    from backend.services import chat_image_gen

    pid = (progress_id or "").strip() or f"imgedit-{uuid.uuid4().hex[:10]}"
    t0 = time.time()
    try:
        answer, sources = await run_in_threadpool(
            chat_image_gen.handle_message,
            clean_prompt,
            progress_id=pid,
            layout=layout,
            input_image_bytes=img_bytes,
            strength=max(0.1, min(0.95, float(strength))),
        )
        steps = get_progress(pid).get("steps") or []
    except RuntimeError as err:
        raise HTTPException(status_code=503, detail=str(err))
    finally:
        finish_progress(pid)

    elapsed = round(time.time() - t0, 2)
    ext_id = extraction_id
    if ext_id:
        ext = db.get_extraction(ext_id)
        if ext and (ext.get("user_id") == user["id"] or user.get("role") == "admin"):
            db.add_chat_message(ext_id, "user", f"{clean_prompt} (image: {image.filename or 'upload'})")
            db.add_chat_message(ext_id, "assistant", answer, model="Z-Image Turbo", sources=sources, tokens=0, took=elapsed)
        else:
            ext_id = None
    if not ext_id:
        title = clean_prompt[:60] + ("…" if len(clean_prompt) > 60 else "")
        ext_id = db.record_extraction(
            user_id=user["id"],
            api_key_id=key["id"] if key else None,
            filename=title,
            model="Z-Image Turbo",
            method="image-edit",
            prompt_tokens=0,
            completion_tokens=0,
            took_seconds=elapsed,
            text=answer,
            prompt=clean_prompt,
            meta={"kind": "answer", "sources": sources, "steps": steps},
        )

    return {
        "extraction_id": ext_id,
        "text": answer,
        "model": "Z-Image Turbo",
        "sources": sources,
        "steps": steps,
        "tokens": 0,
        "took": elapsed,
    }
