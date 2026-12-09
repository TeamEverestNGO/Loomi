"""Web UI OCR, unified message upload, and text Q&A endpoints (/api/models, /api/text-models, /api/messages, /api/ocr, /api/chat)."""
import re
import time
import uuid
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse

import db
from backend.config import load_models
from backend.deps import get_current_user, require_user
from backend.schemas import ChatRequest
from backend.services.attachments import build_attachment_context, process_attachments
from backend.services.audio_engine import transcribe_bytes
from backend.services.chat_context import build_history, build_tool_memory
from backend.services.mcp_client import parse_mcp_ids
from backend.services.ocr_engine import (
    apply_user_prompt,
    execute_ocr_multi_upload,
    execute_ocr_upload,
    finish_progress,
    get_progress,
    is_online,
    list_text_models,
)

router = APIRouter(prefix="/api", tags=["ocr"])
_ENGINE_RE = re.compile(r"(chandra|whisper|ocr)", re.IGNORECASE)


def display_model(model_id: Optional[str], user: Optional[dict]) -> str:
    """Friendly name for a text model, skill, or dot. Never leaks an engine name."""
    mid = (model_id or "").strip()
    if mid.startswith("dot:"):
        try:
            d = db.get_dot(int(mid.split(":", 1)[1]), user["id"] if user else None)
            return (d or {}).get("name") or "Assistant"
        except Exception:
            return "Assistant"
    if mid.startswith("skill:"):
        try:
            s = db.get_skilled_model(int(mid.split(":", 1)[1]))
            return (s or {}).get("name") or "Assistant"
        except Exception:
            return "Assistant"
    for m in list_text_models(user):
        if m["id"] == mid:
            return m.get("label") or mid
    if not mid or _ENGINE_RE.search(mid):
        return "Assistant"
    return mid


def _own_extraction(ext_id: Optional[int], user: dict):
    if not ext_id:
        return None
    ext = db.get_extraction_by_id(ext_id)
    if not ext or not (ext.get("user_id") == user["id"] or user.get("role") == "admin"):
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return ext


@router.get("/models")
def list_models():
    models = load_models()
    return [
        {"id": m["id"], "label": m.get("label", m["id"]), "online": is_online(m)}
        for m in models.values()
    ]


@router.get("/text-models")
def get_text_models(user_and_key=Depends(get_current_user)):
    user, _ = user_and_key
    return list_text_models(user)


@router.get("/ocr/progress/{progress_id}")
def ocr_progress(progress_id: str):
    """Return live extraction step progress for a running upload."""
    return get_progress(progress_id)


@router.post("/messages")
def post_message(
    message: Optional[str] = Form(None),
    files: list[UploadFile] = File(default=[]),
    text_model: Optional[str] = Form(None),
    web_search: bool = Form(False),
    mcp_ids: Optional[str] = Form(None),
    extraction_id: Optional[int] = Form(None),
    progress_id: Optional[str] = Form(None),
    audio_model: Optional[str] = Form(None),
    audio_language: Optional[str] = Form("auto"),
    user_and_key=Depends(require_user),
):
    """Process one or more uploaded attachments (optionally with a prompt) in a unified message endpoint."""
    user, key = user_and_key
    q = (message or "").strip()
    ext = _own_extraction(extraction_id, user)
    history = build_history(ext) if ext else None
    tool_memory = build_tool_memory(ext) if ext else ""

    items = [(Path(f.filename or f"file-{i + 1}").name, f.file.read(), f.content_type or "") for i, f in enumerate(files)]

    def transcribe(name: str, data: bytes) -> tuple[str, int, int]:
        return transcribe_bytes(name, data, model_id=audio_model, language=audio_language)

    pid = (progress_id or "").strip() or f"m-{uuid.uuid4().hex[:10]}"
    steps: list = []
    try:
        res = process_attachments(
            items,
            user_q=q,
            text_model=text_model,
            user=user,
            mcp_ids=parse_mcp_ids(mcp_ids),
            progress_id=pid,
            transcribe=transcribe,
            web_search=web_search,
            history=history,
            tool_memory=tool_memory,
        )
        steps = get_progress(pid).get("steps") or []
    except HTTPException:
        raise
    except Exception as e:
        rid = uuid.uuid4().hex[:8]
        print(f"[messages:{rid}] {e!r}", flush=True)
        raise HTTPException(status_code=500, detail=f"Something went wrong reading that. (ref {rid})")
    finally:
        finish_progress(pid)

    try:
        shown = display_model(res["used_model"] or text_model, user)
        total = res["prompt_tokens"] + res["completion_tokens"]
        names = ", ".join(a["name"] for a in res["attachments"])
        meta = {
            "kind": res["kind"],
            "sources": res["sources"],
            "steps": steps,
            "attachments": res["attachments"],  # raw text stays server-side
        }

        if ext:
            db.add_chat_message(ext["id"], "user", q or f"Attached: {names}")
            db.add_chat_message(ext["id"], "assistant", res["text"], model=shown, sources=res["sources"], tokens=total, took=res["took"])
            db.merge_extraction_meta(ext["id"], {"attachments": res["attachments"]})
            ext_id = ext["id"]
        else:
            ext_id = db.record_extraction(
                user_id=user["id"],
                api_key_id=key["id"] if key else None,
                filename=names[:80] or "Conversation",
                model=shown,
                method=f"web-{res['kind']}",
                prompt_tokens=res["prompt_tokens"],
                completion_tokens=res["completion_tokens"],
                took_seconds=res["took"],
                text=res["text"],
                prompt=q,
                meta=meta,
            )
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        rid = uuid.uuid4().hex[:8]
        print(f"[messages:save:{rid}] {e!r}", flush=True)
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Failed to save result. (ref {rid})")
    return {
        "extraction_id": ext_id,
        "kind": res["kind"],
        "text": res["text"],
        "model": shown,
        "sources": res["sources"],
        "steps": steps,
        "took": res["took"],
        "tokens": total,
        "attachments": [{k: v for k, v in a.items() if k != "text"} for a in res["attachments"]],
    }


@router.post("/ocr")
def ocr(
    file: UploadFile = File(...),
    model: Optional[str] = "chandra",
    prompt: Optional[str] = Form(None),
    text_model: Optional[str] = Form(None),
    mcp_ids: Optional[str] = Form(None),
    progress_id: Optional[str] = Form(None),
    user_and_key=Depends(get_current_user),
):
    user, key = user_and_key
    try:
        res = execute_ocr_upload(
            file,
            model,
            user,
            key,
            method="vllm-direct",
            custom_prompt=prompt,
            text_model=text_model,
            progress_id=progress_id,
            mcp_ids=parse_mcp_ids(mcp_ids),
        )
    except Exception as e:
        err = f"OCR failed: {e}"
        print(f"[ocr:{model or 'chandra'}] {err}", flush=True)
        return JSONResponse({"error": err}, status_code=500)

    return {
        "extraction_id": res["ext_id"],
        "filename": res["filename"],
        "model": res["model"],
        "method": res["method"],
        "text": res["text"],
        "took": res["took"],
        "tokens": res["total_tokens"],
    }


@router.post("/ocr/multi")
def ocr_multi(
    files: list[UploadFile] = File(...),
    model: Optional[str] = "chandra",
    prompt: Optional[str] = Form(None),
    text_model: Optional[str] = Form(None),
    mcp_ids: Optional[str] = Form(None),
    extraction_id: Optional[int] = Form(None),
    progress_id: Optional[str] = Form(None),
    user_and_key=Depends(get_current_user),
):
    user, key = user_and_key
    try:
        res = execute_ocr_multi_upload(
            files,
            model,
            user,
            key,
            custom_prompt=prompt,
            text_model=text_model,
            extraction_id=extraction_id,
            progress_id=progress_id,
            mcp_ids=parse_mcp_ids(mcp_ids),
        )
    except HTTPException:
        raise
    except Exception as e:
        err = f"OCR failed: {e}"
        print(f"[ocr:{model or 'chandra'}] {err}", flush=True)
        return JSONResponse({"error": err}, status_code=500)

    return {
        "extraction_id": res["ext_id"],
        "filename": res["filename"],
        "model": res["model"],
        "method": res["method"],
        "text": res["text"],
        "took": res["took"],
        "tokens": res["total_tokens"],
    }


@router.post("/chat")
def chat_with_extraction(req: ChatRequest, user_and_key=Depends(require_user)):
    """Chat with the selected text model (persisted to SQLite, with server-side attachment context)."""
    user, _ = user_and_key
    question = (req.question or "").strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question is required")

    t0 = time.time()
    ext = _own_extraction(req.extraction_id, user)
    history = build_history(ext) if ext else req.history
    tool_memory = build_tool_memory(ext) if ext else ""
    if ext:
        context = build_attachment_context(ext)
        if (
            not context
            and (ext.get("meta") or {}).get("kind") != "answer"
            and ext.get("method") not in ("text-chat", "web-answer")
        ):
            context = ext.get("text") or ""
    else:
        context = req.context or ""

    pid = (req.progress_id or "").strip() or f"chat-{uuid.uuid4().hex[:10]}"
    try:
        answer, prompt_tokens, completion_tokens, used_model, sources = apply_user_prompt(
            context,
            question,
            text_model=req.model,
            history=history,
            tool_memory=tool_memory,
            web_search=req.web_search,
            user=user,
            mcp_ids=req.mcp_ids,
            progress_id=pid,
            chat_id=ext["id"] if ext else None,
        )
        steps = get_progress(pid).get("steps") or []
    finally:
        finish_progress(pid)
    elapsed = round(time.time() - t0, 2)
    total_tokens = prompt_tokens + completion_tokens
    shown = display_model(used_model or req.model, user)

    ext_id = ext["id"] if ext else None
    if ext_id:
        db.add_chat_message(ext_id, "user", question)
        db.add_chat_message(ext_id, "assistant", answer, model=shown, sources=sources, tokens=total_tokens, took=elapsed)
    else:
        title = question[:60] + ("…" if len(question) > 60 else "")
        ext_id = db.record_extraction(
            user_id=user["id"],
            api_key_id=None,
            filename=title,
            model=shown,
            method="text-chat",
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            took_seconds=elapsed,
            text=answer,
            prompt=question,
            meta={"kind": "answer", "sources": sources, "steps": steps},
        )
        from backend.services import certificate_service

        u_job = certificate_service.STORE.get(f"user:{user['id']}")
        if u_job and u_job.get("status") in ("preview", "needs_info"):
            certificate_service.STORE.put(f"chat:{ext_id}", u_job)

    return {
        "extraction_id": ext_id,
        "text": answer,
        "model": shown,
        "sources": sources,
        "steps": steps,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "tokens": total_tokens,
        "took": elapsed,
    }
