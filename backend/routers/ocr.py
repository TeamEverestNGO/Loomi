"""Web UI OCR, unified message upload, and text Q&A endpoints (/api/models, /api/text-models, /api/messages, /api/ocr, /api/chat)."""
import io
import re
import threading
import time
import uuid
from pathlib import Path
from types import SimpleNamespace
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile as StarletteUploadFile

import db
from backend.config import load_models
from backend.deps import get_current_user, require_user
from backend.schemas import ChatRequest
from backend.services.attachments import build_attachment_context, process_attachments
from backend.services.audio_engine import transcribe_bytes
from backend.services.chat_context import build_history, build_tool_memory
from backend.services.mcp_client import parse_mcp_ids
from backend.services.progress import emit_progress, set_progress_result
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
    async_mode: bool = Form(False),
    user_and_key=Depends(require_user),
):
    """Process one or more uploaded attachments (optionally with a prompt) in a unified message endpoint."""
    user, key = user_and_key
    q = (message or "").strip()
    ext = _own_extraction(extraction_id, user)
    history = build_history(ext) if ext else None
    tool_memory = build_tool_memory(ext) if ext else ""

    items = [(Path(f.filename or f"file-{i + 1}").name, f.file.read(), f.content_type or "") for i, f in enumerate(files)]
    file_names = ", ".join(name for name, _, _ in items)[:255]

    def transcribe(name: str, data: bytes) -> tuple[str, int, int]:
        return transcribe_bytes(name, data, model_id=audio_model, language=audio_language)

    pid = (progress_id or "").strip() or f"m-{uuid.uuid4().hex[:10]}"

    def _run_message_job() -> dict:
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
        except HTTPException as he:
            db.log_error(
                "messages",
                he.detail,
                user_id=user.get("id") if user else None,
                endpoint="/api/messages",
                filename=file_names,
                model=str(text_model or ""),
                status_code=he.status_code,
            )
            raise
        except Exception as e:
            import traceback
            rid = uuid.uuid4().hex[:8]
            print(f"[messages:{rid}] {e!r}", flush=True)
            db.log_error(
                "messages",
                f"{e} (ref {rid})",
                user_id=user.get("id") if user else None,
                endpoint="/api/messages",
                filename=file_names,
                model=str(text_model or ""),
                status_code=500,
                details=traceback.format_exc(),
            )
            raise HTTPException(status_code=500, detail=f"Something went wrong reading that. (ref {rid})")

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
            db.log_error(
                "messages:save",
                f"{e} (ref {rid})",
                user_id=user.get("id") if user else None,
                endpoint="/api/messages",
                filename=file_names,
                model=str(text_model or ""),
                status_code=500,
                details=traceback.format_exc(),
            )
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

    if async_mode:
        emit_progress(pid, f"Uploading {len(items) or 1} file(s) for extraction.")

        def _bg():
            try:
                payload = _run_message_job()
                set_progress_result(pid, result=payload)
            except HTTPException as he:
                set_progress_result(pid, error=str(he.detail or "Extraction failed"))
            except Exception as exc:
                set_progress_result(pid, error=str(exc))
            finally:
                finish_progress(pid)

        threading.Thread(target=_bg, daemon=True).start()
        return {"ok": True, "async": True, "progress_id": pid}

    try:
        return _run_message_job()
    finally:
        finish_progress(pid)


def _resolve_skill_or_model(text_model: Optional[str], skill_name: Optional[str] = None) -> Optional[str]:
    """Resolve a skill name (e.g. 'Home visit') or 'skill:9' into 'skill:<id>' automatically."""
    candidate = (skill_name or text_model or "").strip()
    if not candidate:
        return None
    if candidate.startswith("skill:"):
        return candidate
    from backend.db.skills import get_skilled_model_by_name
    found = get_skilled_model_by_name(candidate)
    if found:
        return f"skill:{found['id']}"
    return text_model


@router.post("/ocr")
async def ocr(
    request: Request,
    model: Optional[str] = "chandra",
    prompt: Optional[str] = None,
    text_model: Optional[str] = None,
    skill: Optional[str] = None,
    mcp_ids: Optional[str] = None,
    progress_id: Optional[str] = None,
    user_and_key=Depends(get_current_user),
):
    user, key = user_and_key
    upload_obj = None
    form_data = {}
    ctype = (request.headers.get("content-type") or "").lower()

    if "multipart/form-data" in ctype or "application/x-www-form-urlencoded" in ctype:
        form = await request.form()
        for k, v in form.multi_items():
            if isinstance(v, (UploadFile, StarletteUploadFile)) or (hasattr(v, "file") and hasattr(v, "filename")):
                if upload_obj is None:
                    upload_obj = v
            else:
                form_data[k] = str(v)
    elif "application/json" in ctype:
        try:
            body = await request.json()
            if isinstance(body, dict):
                form_data = {k: str(v) for k, v in body.items() if v is not None}
        except Exception:
            pass
    else:
        raw_body = await request.body()
        if raw_body.lstrip().startswith(b"%PDF-"):
            upload_obj = SimpleNamespace(filename="upload.pdf", file=io.BytesIO(raw_body))

    eff_prompt = form_data.get("prompt") or prompt
    eff_skill = form_data.get("skill") or skill
    eff_text_model = _resolve_skill_or_model(form_data.get("text_model") or text_model, eff_skill)
    eff_mcp = form_data.get("mcp_ids") or mcp_ids
    eff_prog = form_data.get("progress_id") or progress_id

    # If Zoho sent a Home Visit request without specifying a skill, auto-select the "Home visit" skill.
    if not eff_text_model and any(k in form_data for k in ("applicant_id", "student_name", "Upload_Home_Visit_Form")):
        eff_text_model = _resolve_skill_or_model(None, "Home visit")

    if upload_obj is None:
        # Check if Zoho sent a Creator download path or record+filename reference instead of file bytes
        raw_file_ref = form_data.get("file") or form_data.get("Upload_Home_Visit_Form") or ""
        zoho_rec_id = (form_data.get("zoho_record_id") or form_data.get("record_id") or "").strip()
        zoho_report = (form_data.get("zoho_report") or "Volunteer_Home_Visited_Form_Report").strip()
        zoho_field = (form_data.get("zoho_field") or "Upload_Home_Visit_Form").strip()
        zoho_file = (form_data.get("zoho_filename") or raw_file_ref).strip()
        if "/download?filepath=" not in raw_file_ref and zoho_rec_id and zoho_file:
            import os
            from urllib.parse import quote
            owner = os.getenv("ZOHO_ACCOUNT_OWNER", "teameverest").strip()
            app_name = os.getenv("ZOHO_APP_LINK_NAME", "iatc-selection-one-app").strip()
            # Zoho STRINGLIST may arrive as '["file.pdf"]' or 'file.pdf'
            if zoho_file.startswith("[") and zoho_file.endswith("]"):
                zoho_file = zoho_file[1:-1].strip().strip('"').strip("'")
            raw_file_ref = f"/api/v2/{owner}/{app_name}/report/{zoho_report}/{zoho_rec_id}/{zoho_field}/download?filepath={quote(zoho_file)}"
        if "/download?filepath=" in raw_file_ref:
            try:
                from backend.services.zoho_files import download_creator_file
                local_path = await run_in_threadpool(download_creator_file, raw_file_ref)
                upload_obj = SimpleNamespace(filename=local_path.name, file=io.BytesIO(local_path.read_bytes()))
            except Exception as dl_err:
                db.log_error("ocr", f"Zoho file download failed: {dl_err}", user_id=user.get("id") if user else None, endpoint="/api/ocr", status_code=400)
                return JSONResponse({"error": f"Could not download Zoho file: {dl_err}"}, status_code=400)

    if upload_obj is None:
        keys_seen = list(form_data.keys())
        msg = f"No uploaded file found in request (content-type={ctype!r}, fields={keys_seen})"
        print(f"[ocr:400] {msg}", flush=True)
        db.log_error("ocr", msg, user_id=user.get("id") if user else None, endpoint="/api/ocr", status_code=400)
        return JSONResponse({"error": msg}, status_code=400)

    try:
        res = await run_in_threadpool(
            execute_ocr_upload,
            upload_obj,
            model,
            user,
            key,
            method="vllm-direct",
            custom_prompt=eff_prompt,
            text_model=eff_text_model,
            progress_id=eff_prog,
            mcp_ids=parse_mcp_ids(eff_mcp),
        )
    except Exception as e:
        import traceback
        err = f"OCR failed: {e}"
        print(f"[ocr:{model or 'chandra'}] {err}", flush=True)
        db.log_error(
            "ocr",
            err,
            user_id=user.get("id") if user else None,
            endpoint="/api/ocr",
            filename=str(getattr(upload_obj, "filename", "") or ""),
            model=str(eff_text_model or model or "chandra"),
            status_code=500,
            details=traceback.format_exc(),
        )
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


@router.post("/zoho/home-visit")
async def trigger_zoho_home_visit(
    request: Request,
    background_tasks: BackgroundTasks,
    user_and_key=Depends(get_current_user),
):
    """Trigger-only endpoint for Zoho Creator: queues Home Visit skill extraction + Zoho sync in background."""
    user, _ = user_and_key
    form_data = {}
    raw_pdf_bytes = None
    zoho_filename = ""
    ctype = (request.headers.get("content-type") or "").lower()

    if "multipart/form-data" in ctype or "application/x-www-form-urlencoded" in ctype:
        form = await request.form()
        for k, v in form.multi_items():
            if isinstance(v, (UploadFile, StarletteUploadFile)) or (hasattr(v, "file") and hasattr(v, "filename")):
                if raw_pdf_bytes is None:
                    raw_pdf_bytes = await v.read()
                    zoho_filename = str(getattr(v, "filename", "") or "")
            else:
                form_data[k] = str(v)
    else:
        try:
            body = await request.json()
            if isinstance(body, dict):
                form_data = {k: str(v) for k, v in body.items() if v is not None}
        except Exception:
            pass

    applicant_id = (form_data.get("applicant_id") or form_data.get("zoho_record_id") or "").strip()
    zoho_rec_id = (form_data.get("zoho_record_id") or form_data.get("record_id") or "").strip()
    student_name = (form_data.get("student_name") or "").strip()
    zoho_report = (form_data.get("zoho_report") or "Volunteer_Home_Visited_Form_Report").strip()
    zoho_field = (form_data.get("zoho_field") or "Upload_Home_Visit_Form").strip()
    zoho_filename = (form_data.get("zoho_filename") or zoho_filename).strip()

    if not applicant_id:
        raise HTTPException(status_code=400, detail="applicant_id or zoho_record_id is required")
    if raw_pdf_bytes is None and not (zoho_rec_id and zoho_filename):
        raise HTTPException(status_code=400, detail="Either uploaded file or zoho_record_id + zoho_filename is required")

    from backend.services.home_visit_sync import run_home_visit_job, upsert_home_visit_record
    upsert_home_visit_record(applicant_id, {
        "user_id": user.get("id") if user else None,
        "zoho_source_record_id": zoho_rec_id,
        "student_full_name": student_name,
        "status": "queued",
        "sync_error": "",
    })
    background_tasks.add_task(
        run_home_visit_job,
        applicant_id=applicant_id,
        zoho_source_record_id=zoho_rec_id,
        zoho_report=zoho_report,
        zoho_field=zoho_field,
        zoho_filename=zoho_filename,
        raw_pdf_bytes=raw_pdf_bytes,
        student_name=student_name,
        user_id=user.get("id") if user else None,
    )
    return {"ok": True, "status": "queued", "applicant_id": applicant_id}


@router.get("/home-visits")
def get_home_visits_dashboard(limit: int = 500, user_and_key=Depends(require_user)):
    """Return Home Visit API extraction stats and records for the signed-in user."""
    user, _ = user_and_key
    from backend.services.home_visit_sync import list_home_visit_dashboard
    return list_home_visit_dashboard(limit=limit, user_id=user["id"])


@router.post("/home-visits/{applicant_id}/resync")
def resync_home_visit(applicant_id: str, user_and_key=Depends(require_user)):
    """Re-push an extracted Home Visit record to Zoho Creator."""
    user, _ = user_and_key
    from backend.services.home_visit_sync import resync_home_visit_record
    try:
        return resync_home_visit_record(applicant_id, user_id=user["id"])
    except ValueError as err:
        raise HTTPException(status_code=404, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Zoho sync failed: {err}")


@router.delete("/home-visits/{applicant_id}")
def remove_home_visit(applicant_id: str, user_and_key=Depends(require_user)):
    """Delete a Home Visit extraction record."""
    user, _ = user_and_key
    from backend.services.home_visit_sync import delete_home_visit_record
    if not delete_home_visit_record(applicant_id, user_id=user["id"]):
        raise HTTPException(status_code=404, detail="Record not found")
    return {"ok": True}


@router.api_route("/zoho/fee-request", methods=["GET", "HEAD"])
def verify_zoho_fee_request_webhook():
    return {"ok": True, "webhook": "fee-request"}


@router.post("/zoho/fee-request")
async def trigger_zoho_fee_request(
    request: Request,
    background_tasks: BackgroundTasks,
    user_and_key=Depends(get_current_user),
):
    """Trigger-only webhook for Zoho Fee Request report: runs Bill, Bank, Bonafide subagents."""
    user, _ = user_and_key
    body = {}
    try:
        raw = await request.json()
        if isinstance(raw, dict):
            body = raw
    except Exception:
        try:
            form = await request.form()
            body = {k: str(v) for k, v in form.items()}
        except Exception:
            pass

    data = body.get("data") if isinstance(body.get("data"), dict) else body
    qp = request.query_params
    zoho_rec_id = str(
        data.get("zoho_record_id")
        or data.get("record_id")
        or data.get("ID")
        or body.get("zoho_record_id")
        or body.get("record_id")
        or body.get("ID")
        or qp.get("zoho_record_id")
        or qp.get("record_id")
        or qp.get("ID")
        or ""
    ).strip()
    from backend.services.fee_request_agent import run_fee_request_agent, sync_new_fee_requests, upsert_fee_request

    if zoho_rec_id:
        upsert_fee_request(zoho_rec_id, {
            "user_id": user.get("id") if user else None,
            "scholar_id": str(body.get("scholar_id") or body.get("Actual_Scholar_ID") or ""),
            "scholar_name": str(body.get("scholar_name") or body.get("Actual_Scholar_Name") or ""),
            "status": "queued",
        })
        background_tasks.add_task(run_fee_request_agent, zoho_rec_id, None, user.get("id") if user else None)
        return {"ok": True, "status": "queued", "zoho_record_id": zoho_rec_id}

    # If no specific ID was passed, poll Zoho report for any new records.
    return await run_in_threadpool(sync_new_fee_requests, user.get("id") if user else None)


@router.get("/fee-requests")
def get_fee_requests_dashboard(limit: int = 500, user_and_key=Depends(require_user)):
    """Return Fee Request multi-agent extraction stats and records for the signed-in user."""
    user, _ = user_and_key
    from backend.services.fee_request_agent import list_fee_request_dashboard
    return list_fee_request_dashboard(limit=limit, user_id=user["id"])


@router.post("/fee-requests/sync")
def sync_fee_requests(user_and_key=Depends(require_user)):
    """Check OCR_Active_Scholar_Fee_Request_Signup_Report for new records and run the 3 subagents."""
    user, _ = user_and_key
    from backend.services.fee_request_agent import sync_new_fee_requests
    try:
        return sync_new_fee_requests(user.get("id") if user else None)
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Zoho Fee Request sync failed: {err}")


@router.post("/fee-requests/{zoho_record_id}/rerun")
def rerun_fee_request(zoho_record_id: str, background_tasks: BackgroundTasks, user_and_key=Depends(require_user)):
    """Re-run all 3 subagents (Bill Receipt, Bank Passbook, Bonafide) for a Fee Request record."""
    user, _ = user_and_key
    from backend.services.fee_request_agent import run_fee_request_agent, upsert_fee_request
    upsert_fee_request(zoho_record_id, {"user_id": user["id"], "status": "queued", "error_message": ""})
    background_tasks.add_task(run_fee_request_agent, zoho_record_id, None, user["id"])
    return {"ok": True, "status": "queued", "zoho_record_id": zoho_record_id}


@router.post("/fee-requests/{zoho_record_id}/push-zoho")
def push_fee_request_zoho(zoho_record_id: str, user_and_key=Depends(require_user)):
    """Push Fee Request extracted fields & Ai_softcopy_status to Zoho Creator OCR_Extraction_From_Report."""
    from backend.services.fee_request_agent import push_fee_request_to_zoho
    try:
        return push_fee_request_to_zoho(zoho_record_id)
    except ValueError as err:
        raise HTTPException(status_code=404, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=str(err))


@router.delete("/fee-requests/{zoho_record_id}")
def remove_fee_request(zoho_record_id: str, user_and_key=Depends(require_user)):
    """Delete a Fee Request extraction record."""
    user, _ = user_and_key
    from backend.services.fee_request_agent import delete_fee_request_record
    if not delete_fee_request_record(zoho_record_id, user_id=user["id"]):
        raise HTTPException(status_code=404, detail="Record not found")
    return {"ok": True}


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
    except HTTPException as he:
        db.log_error(
            "ocr:multi",
            he.detail,
            user_id=user.get("id") if user else None,
            endpoint="/api/ocr/multi",
            filename=", ".join(f.filename or "file" for f in files)[:255],
            model=str(text_model or model or "chandra"),
            status_code=he.status_code,
        )
        raise
    except Exception as e:
        import traceback
        err = f"OCR failed: {e}"
        print(f"[ocr:{model or 'chandra'}] {err}", flush=True)
        db.log_error(
            "ocr:multi",
            err,
            user_id=user.get("id") if user else None,
            endpoint="/api/ocr/multi",
            filename=", ".join(f.filename or "file" for f in files)[:255],
            model=str(text_model or model or "chandra"),
            status_code=500,
            details=traceback.format_exc(),
        )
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


@router.post("/zoho/home-visit")
async def trigger_zoho_home_visit(
    request: Request,
    background_tasks: BackgroundTasks,
    user_and_key=Depends(get_current_user),
):
    """Trigger-only endpoint for Zoho Creator: queues Home Visit skill extraction + Zoho sync in background."""
    user, _ = user_and_key
    form_data = {}
    raw_pdf_bytes = None
    zoho_filename = ""
    ctype = (request.headers.get("content-type") or "").lower()

    if "multipart/form-data" in ctype or "application/x-www-form-urlencoded" in ctype:
        form = await request.form()
        for k, v in form.multi_items():
            if isinstance(v, (UploadFile, StarletteUploadFile)) or (hasattr(v, "file") and hasattr(v, "filename")):
                if raw_pdf_bytes is None:
                    raw_pdf_bytes = await v.read()
                    zoho_filename = str(getattr(v, "filename", "") or "")
            else:
                form_data[k] = str(v)
    else:
        try:
            body = await request.json()
            if isinstance(body, dict):
                form_data = {k: str(v) for k, v in body.items() if v is not None}
        except Exception:
            pass

    applicant_id = (form_data.get("applicant_id") or form_data.get("zoho_record_id") or "").strip()
    zoho_rec_id = (form_data.get("zoho_record_id") or form_data.get("record_id") or "").strip()
    student_name = (form_data.get("student_name") or "").strip()
    zoho_report = (form_data.get("zoho_report") or "Volunteer_Home_Visited_Form_Report").strip()
    zoho_field = (form_data.get("zoho_field") or "Upload_Home_Visit_Form").strip()
    zoho_filename = (form_data.get("zoho_filename") or zoho_filename).strip()

    if not applicant_id:
        raise HTTPException(status_code=400, detail="applicant_id or zoho_record_id is required")
    if raw_pdf_bytes is None and not (zoho_rec_id and zoho_filename):
        raise HTTPException(status_code=400, detail="Either uploaded file or zoho_record_id + zoho_filename is required")

    from backend.services.home_visit_sync import run_home_visit_job, upsert_home_visit_record
    upsert_home_visit_record(applicant_id, {
        "user_id": user.get("id") if user else None,
        "zoho_source_record_id": zoho_rec_id,
        "student_full_name": student_name,
        "status": "queued",
        "sync_error": "",
    })
    background_tasks.add_task(
        run_home_visit_job,
        applicant_id=applicant_id,
        zoho_source_record_id=zoho_rec_id,
        zoho_report=zoho_report,
        zoho_field=zoho_field,
        zoho_filename=zoho_filename,
        raw_pdf_bytes=raw_pdf_bytes,
        student_name=student_name,
        user_id=user.get("id") if user else None,
    )
    return {"ok": True, "status": "queued", "applicant_id": applicant_id}


@router.get("/home-visits")
def get_home_visits_dashboard(limit: int = 500, user_and_key=Depends(require_user)):
    """Return Home Visit API extraction stats and records for the signed-in user."""
    user, _ = user_and_key
    from backend.services.home_visit_sync import list_home_visit_dashboard
    return list_home_visit_dashboard(limit=limit, user_id=user["id"])


@router.post("/home-visits/{applicant_id}/resync")
def resync_home_visit(applicant_id: str, user_and_key=Depends(require_user)):
    """Re-push an extracted Home Visit record to Zoho Creator."""
    user, _ = user_and_key
    from backend.services.home_visit_sync import resync_home_visit_record
    try:
        return resync_home_visit_record(applicant_id, user_id=user["id"])
    except ValueError as err:
        raise HTTPException(status_code=404, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Zoho sync failed: {err}")


@router.delete("/home-visits/{applicant_id}")
def remove_home_visit(applicant_id: str, user_and_key=Depends(require_user)):
    """Delete a Home Visit extraction record."""
    user, _ = user_and_key
    from backend.services.home_visit_sync import delete_home_visit_record
    if not delete_home_visit_record(applicant_id, user_id=user["id"]):
        raise HTTPException(status_code=404, detail="Record not found")
    return {"ok": True}


@router.api_route("/zoho/fee-request", methods=["GET", "HEAD"])
def verify_zoho_fee_request_webhook():
    return {"ok": True, "webhook": "fee-request"}


@router.post("/zoho/fee-request")
async def trigger_zoho_fee_request(
    request: Request,
    background_tasks: BackgroundTasks,
    user_and_key=Depends(get_current_user),
):
    """Trigger-only webhook for Zoho Fee Request report: runs Bill, Bank, Bonafide subagents."""
    user, _ = user_and_key
    body = {}
    try:
        raw = await request.json()
        if isinstance(raw, dict):
            body = raw
    except Exception:
        try:
            form = await request.form()
            body = {k: str(v) for k, v in form.items()}
        except Exception:
            pass

    data = body.get("data") if isinstance(body.get("data"), dict) else body
    qp = request.query_params
    zoho_rec_id = str(
        data.get("zoho_record_id")
        or data.get("record_id")
        or data.get("ID")
        or body.get("zoho_record_id")
        or body.get("record_id")
        or body.get("ID")
        or qp.get("zoho_record_id")
        or qp.get("record_id")
        or qp.get("ID")
        or ""
    ).strip()
    from backend.services.fee_request_agent import run_fee_request_agent, sync_new_fee_requests, upsert_fee_request

    if zoho_rec_id:
        upsert_fee_request(zoho_rec_id, {
            "user_id": user.get("id") if user else None,
            "scholar_id": str(body.get("scholar_id") or body.get("Actual_Scholar_ID") or ""),
            "scholar_name": str(body.get("scholar_name") or body.get("Actual_Scholar_Name") or ""),
            "status": "queued",
        })
        background_tasks.add_task(run_fee_request_agent, zoho_rec_id, None, user.get("id") if user else None)
        return {"ok": True, "status": "queued", "zoho_record_id": zoho_rec_id}

    # If no specific ID was passed, poll Zoho report for any new records.
    return await run_in_threadpool(sync_new_fee_requests, user.get("id") if user else None)


@router.get("/fee-requests")
def get_fee_requests_dashboard(limit: int = 500, user_and_key=Depends(require_user)):
    """Return Fee Request multi-agent extraction stats and records for the signed-in user."""
    user, _ = user_and_key
    from backend.services.fee_request_agent import list_fee_request_dashboard
    return list_fee_request_dashboard(limit=limit, user_id=user["id"])


@router.post("/fee-requests/sync")
def sync_fee_requests(user_and_key=Depends(require_user)):
    """Check OCR_Active_Scholar_Fee_Request_Signup_Report for new records and run the 3 subagents."""
    user, _ = user_and_key
    from backend.services.fee_request_agent import sync_new_fee_requests
    try:
        return sync_new_fee_requests(user.get("id") if user else None)
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Zoho Fee Request sync failed: {err}")


@router.post("/fee-requests/{zoho_record_id}/rerun")
def rerun_fee_request(zoho_record_id: str, background_tasks: BackgroundTasks, user_and_key=Depends(require_user)):
    """Re-run all 3 subagents (Bill Receipt, Bank Passbook, Bonafide) for a Fee Request record."""
    user, _ = user_and_key
    from backend.services.fee_request_agent import run_fee_request_agent, upsert_fee_request
    upsert_fee_request(zoho_record_id, {"user_id": user["id"], "status": "queued", "error_message": ""})
    background_tasks.add_task(run_fee_request_agent, zoho_record_id, None, user["id"])
    return {"ok": True, "status": "queued", "zoho_record_id": zoho_record_id}


@router.post("/fee-requests/{zoho_record_id}/push-zoho")
def push_fee_request_zoho(zoho_record_id: str, user_and_key=Depends(require_user)):
    """Push Fee Request extracted fields & Ai_softcopy_status to Zoho Creator OCR_Extraction_From_Report."""
    from backend.services.fee_request_agent import push_fee_request_to_zoho
    try:
        return push_fee_request_to_zoho(zoho_record_id)
    except ValueError as err:
        raise HTTPException(status_code=404, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=str(err))


@router.delete("/fee-requests/{zoho_record_id}")
def remove_fee_request(zoho_record_id: str, user_and_key=Depends(require_user)):
    """Delete a Fee Request extraction record."""
    user, _ = user_and_key
    from backend.services.fee_request_agent import delete_fee_request_record
    if not delete_fee_request_record(zoho_record_id, user_id=user["id"]):
        raise HTTPException(status_code=404, detail="Record not found")
    return {"ok": True}


@router.post("/chat")
def chat_with_extraction(req: ChatRequest, user_and_key=Depends(require_user)):
    """Chat with the selected text model (persisted to SQLite, with server-side attachment context)."""
    user, key = user_and_key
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
            generate_image=req.generate_image,
            image_layout=req.image_layout,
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
            api_key_id=key["id"] if key else None,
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
