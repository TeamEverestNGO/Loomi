"""Dynamic Zoho Extractions (Skills & Agents) API endpoints."""
import os
from typing import Optional

import requests
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from backend.deps import get_current_user, require_user
from backend.services import pipeline_runner
from backend.services.zoho_files import _access_token

router = APIRouter(prefix="/api", tags=["pipelines"])


class PipelineRequest(BaseModel):
    slug: Optional[str] = None
    name: str
    kind: str = "skill"
    description: str = ""
    zoho_app: str = "iatc-selection-one-app"
    source_report: str = ""
    target_form: str = ""
    target_report: str = ""
    steps: list = []
    schema: dict = {}
    sample_markdown: str = ""
    push_to_zoho: bool = False


@router.get("/pipelines")
def list_all_pipelines(user_and_key=Depends(require_user)):
    user, _ = user_and_key
    return pipeline_runner.list_pipelines(user_id=user["id"])


_KNOWN_ZOHO_APPS = [
    {"link_name": "iatc-selection-one-app", "display_name": "IATC Selection One App"},
    {"link_name": "iatc-scholarship", "display_name": "IATC Scholarship"},
    {"link_name": "events-management-system", "display_name": "Events Management System"},
    {"link_name": "test-events-management-system", "display_name": "Test Events Management System"},
    {"link_name": "tech-exploring-app", "display_name": "Tech Exploring App"},
]

_ZOHO_FIELD_TYPE_KIND = {
    1: "text", 2: "text", 3: "text", 4: "text", 5: "number", 6: "number",
    10: "date", 11: "date", 14: "text", 15: "list", 16: "list", 17: "list",
    19: "lookup", 21: "subform", 25: "number", 26: "number",
}


def _zoho_ctx() -> tuple[str, str, dict]:
    tok = _access_token()
    base = (os.getenv("ZOHO_CREATOR_BASE") or os.getenv("ZOHO_BASE_URL") or "https://www.zohoapis.com").rstrip("/")
    owner = os.getenv("ZOHO_ACCOUNT_OWNER", "teameverest").strip()
    return base, owner, {"Authorization": f"Zoho-oauthtoken {tok}"}


@router.get("/pipelines/zoho/apps")
def zoho_list_apps(user_and_key=Depends(require_user)):
    """List Zoho Creator apps (live Meta API if permitted, plus known/configured apps)."""
    user, _ = user_and_key
    seen: dict[str, dict] = {a["link_name"]: dict(a) for a in _KNOWN_ZOHO_APPS}
    for p in pipeline_runner.list_pipelines(user_id=user["id"]):
        app_slug = (p.get("zoho_app") or "").strip()
        if app_slug and app_slug not in seen:
            seen[app_slug] = {"link_name": app_slug, "display_name": app_slug}
    try:
        base, owner, headers = _zoho_ctx()
        for url in (f"{base}/creator/v2.1/meta/{owner}/applications", f"{base}/creator/v2.1/meta/applications"):
            r = requests.get(url, headers=headers, timeout=12)
            if r.ok:
                for item in r.json().get("applications") or []:
                    ln = (item.get("link_name") or "").strip()
                    if ln:
                        seen[ln] = {"link_name": ln, "display_name": item.get("application_name") or item.get("display_name") or ln}
                break
    except Exception:
        pass
    return {"apps": list(seen.values())}


@router.get("/pipelines/zoho/reports")
def zoho_list_reports(app: str = Query(...), user_and_key=Depends(require_user)):
    """List all reports for a Zoho Creator app."""
    clean_app = app.strip()
    if not clean_app:
        raise HTTPException(status_code=400, detail="app is required")
    try:
        base, owner, headers = _zoho_ctx()
        r = requests.get(f"{base}/creator/v2.1/meta/{owner}/{clean_app}/reports", headers=headers, timeout=15)
        if not r.ok:
            raise HTTPException(status_code=502, detail=f"Zoho Creator reports error ({r.status_code}): {r.text[:200]}")
        reports = [
            {"link_name": it.get("link_name") or "", "display_name": it.get("display_name") or it.get("link_name") or ""}
            for it in (r.json().get("reports") or [])
            if it.get("link_name")
        ]
        return {"reports": reports}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Could not fetch Zoho reports: {e}")


@router.get("/pipelines/zoho/forms")
def zoho_list_forms(app: str = Query(...), user_and_key=Depends(require_user)):
    """List all forms for a Zoho Creator app."""
    clean_app = app.strip()
    if not clean_app:
        raise HTTPException(status_code=400, detail="app is required")
    try:
        base, owner, headers = _zoho_ctx()
        r = requests.get(f"{base}/creator/v2.1/meta/{owner}/{clean_app}/forms", headers=headers, timeout=15)
        if not r.ok:
            raise HTTPException(status_code=502, detail=f"Zoho Creator forms error ({r.status_code}): {r.text[:200]}")
        forms = [
            {"link_name": it.get("link_name") or "", "display_name": it.get("display_name") or it.get("link_name") or ""}
            for it in (r.json().get("forms") or [])
            if it.get("link_name")
        ]
        return {"forms": forms}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Could not fetch Zoho forms: {e}")


@router.get("/pipelines/zoho/fields")
def zoho_list_fields(
    app: str = Query(...),
    form: Optional[str] = Query(None),
    report: Optional[str] = Query(None),
    user_and_key=Depends(require_user),
):
    """Fetch field link names from a Zoho Creator form (Meta API) and/or report (Data API sample)."""
    clean_app = app.strip()
    if not clean_app:
        raise HTTPException(status_code=400, detail="app is required")
    base, owner, headers = _zoho_ctx()
    form_fields: list[dict] = []
    report_fields: list[dict] = []

    if form and form.strip():
        r = requests.get(
            f"{base}/creator/v2.1/meta/{owner}/{clean_app}/form/{form.strip()}/fields",
            headers=headers,
            timeout=15,
        )
        if r.ok:
            for f in r.json().get("fields") or []:
                ln = (f.get("link_name") or "").strip()
                if ln:
                    form_fields.append({
                        "link_name": ln,
                        "display_name": f.get("display_name") or ln,
                        "kind": _ZOHO_FIELD_TYPE_KIND.get(f.get("type"), "text"),
                        "mandatory": bool(f.get("mandatory")),
                    })

    if report and report.strip():
        r = requests.get(
            f"{base}/creator/v2.1/data/{owner}/{clean_app}/report/{report.strip()}?max_records=200",
            headers=headers,
            timeout=15,
        )
        if r.ok:
            rows = r.json().get("data") or []
            seen: dict[str, dict] = {}
            for row in rows[:10]:
                if isinstance(row, dict):
                    for k in row.keys():
                        if k not in seen:
                            seen[k] = {"link_name": k, "display_name": k.replace("_", " ")}
            report_fields = list(seen.values())

    return {"form_fields": form_fields, "report_fields": report_fields}


@router.post("/pipelines/sample-extract")
async def sample_extract(
    file: UploadFile = File(...),
    description: str = Form(""),
    skill_id: Optional[str] = Form(None),
    user_and_key=Depends(require_user),
):
    raw = await file.read()
    sid = int(skill_id) if skill_id and str(skill_id).isdigit() else None
    try:
        return await run_in_threadpool(
            pipeline_runner.run_sample_extraction,
            raw,
            file.filename or "sample.pdf",
            description,
            sid,
        )
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Sample extraction failed: {err}")


@router.post("/pipelines")
def create_pipeline(req: PipelineRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    try:
        return pipeline_runner.save_pipeline(user["id"], req.model_dump())
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))


@router.put("/pipelines/{slug}")
def update_pipeline(slug: str, req: PipelineRequest, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    try:
        return pipeline_runner.save_pipeline(user["id"], req.model_dump(), existing_slug=slug)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))


@router.delete("/pipelines/{slug}")
def remove_pipeline(slug: str, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    try:
        if not pipeline_runner.delete_pipeline(slug, user_id=user["id"]):
            raise HTTPException(status_code=404, detail="Pipeline not found")
        return {"ok": True}
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))


@router.get("/pipelines/{slug}/records")
def get_pipeline_records(slug: str, limit: int = 500, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    try:
        return pipeline_runner.list_pipeline_dashboard(slug, user_id=user["id"], limit=limit)
    except ValueError as err:
        raise HTTPException(status_code=404, detail=str(err))


@router.post("/pipelines/{slug}/sync")
def sync_pipeline(slug: str, user_and_key=Depends(require_user)):
    user, _ = user_and_key
    try:
        return pipeline_runner.sync_pipeline_records(slug, user_id=user["id"])
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Sync failed: {err}")


@router.post("/zoho/pipeline/{slug}")
async def trigger_pipeline_webhook(
    slug: str,
    request: Request,
    background_tasks: BackgroundTasks,
    user_and_key=Depends(get_current_user),
):
    """Generic webhook trigger for any dynamic Zoho Skill or Agent pipeline."""
    user, _ = user_and_key
    body = {}
    try:
        raw = await request.json()
        if isinstance(raw, dict):
            body = raw
    except Exception:
        pass
    rid = str(body.get("zoho_record_id") or body.get("record_id") or body.get("ID") or "").strip()
    if rid:
        background_tasks.add_task(pipeline_runner.run_custom_pipeline_record, slug, rid, None, user.get("id") if user else None)
        return {"ok": True, "status": "queued", "slug": slug, "zoho_record_id": rid}
    return await run_in_threadpool(pipeline_runner.sync_pipeline_records, slug, user.get("id") if user else None)


class CollegeWorkdriveSyncRequest(BaseModel):
    folder_url: Optional[str] = None


@router.api_route("/zoho/workdrive/college-model", methods=["GET", "HEAD"])
def verify_college_workdrive_webhook():
    return {"ok": True, "webhook": "college-model-workdrive"}


@router.post("/zoho/workdrive/college-model")
async def college_workdrive_webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    user_and_key=Depends(get_current_user),
):
    """Webhook for Zoho WorkDrive / Zoho Flow / n8n when a new College Model PDF is uploaded."""
    from backend.services.college_workdrive import (
        get_college_workdrive_folder_url,
        parse_workdrive_folder,
        queue_single_workdrive_file,
        sync_college_workdrive,
    )

    user, _ = user_and_key
    uid = user["id"] if user else None
    body: dict = {}
    try:
        raw = await request.json()
        if isinstance(raw, dict):
            body = raw
    except Exception:
        pass

    data = body.get("data") if isinstance(body.get("data"), dict) else body
    attrs = data.get("attributes") if isinstance(data.get("attributes"), dict) else data
    file_id = str(
        data.get("file_id")
        or data.get("resource_id")
        or attrs.get("file_id")
        or attrs.get("resource_id")
        or (data.get("id") if str(data.get("type") or "").lower() in ("files", "file", "") else "")
        or body.get("file_id")
        or body.get("resource_id")
        or ""
    ).strip()
    file_name = str(attrs.get("name") or attrs.get("file_name") or body.get("file_name") or "").strip()
    folder_url = str(body.get("folder_url") or get_college_workdrive_folder_url()).strip()
    folder_id, _ = parse_workdrive_folder(folder_url)

    if file_id:
        return await run_in_threadpool(queue_single_workdrive_file, file_id, file_name, folder_id, uid)

    background_tasks.add_task(sync_college_workdrive, folder_url, user_id=uid, skip_pending=True)
    return {"ok": True, "status": "sync_queued", "folder_id": folder_id}


@router.patch("/college-model/folder")
def update_college_model_folder(
    req: CollegeWorkdriveSyncRequest,
    user_and_key=Depends(require_user),
):
    from backend.services.college_workdrive import save_college_workdrive_folder_url
    try:
        saved = save_college_workdrive_folder_url(req.folder_url or "")
        return {"ok": True, **saved}
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err))


@router.post("/college-model/sync")
async def sync_college_model_workdrive(
    req: CollegeWorkdriveSyncRequest,
    user_and_key=Depends(require_user),
):
    from backend.services.college_workdrive import get_college_workdrive_folder_url, sync_college_workdrive
    user, _ = user_and_key
    url = (req.folder_url or get_college_workdrive_folder_url()).strip()
    try:
        return await run_in_threadpool(sync_college_workdrive, url, user_id=user["id"])
    except Exception as err:
        raise HTTPException(status_code=400, detail=str(err))


@router.post("/college-model/upload")
async def upload_college_model_pdf(
    files: list[UploadFile] = File(default=[]),
    file: Optional[UploadFile] = File(None),
    user_and_key=Depends(require_user),
):
    import io
    import re
    import time
    from pathlib import Path
    from PIL import Image, ImageOps
    from backend.services.college_workdrive import DOWNLOAD_DIR, extract_college_pdf

    user, _ = user_and_key
    uploads = [f for f in (files or []) if f and f.filename]
    if file and file.filename:
        uploads.insert(0, file)
    if not uploads:
        raise HTTPException(status_code=400, detail="Upload a PDF or page images.")

    dest_dir = DOWNLOAD_DIR / "uploads"
    dest_dir.mkdir(parents=True, exist_ok=True)

    if len(uploads) == 1 and uploads[0].filename.lower().endswith(".pdf"):
        fname = uploads[0].filename or "college_interview.pdf"
        safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", fname)
        dest_path = dest_dir / safe_name
        dest_path.write_bytes(await uploads[0].read())
    else:
        pil_pages = []
        for uf in uploads:
            raw = await uf.read()
            if not raw:
                continue
            try:
                img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
                pil_pages.append(img)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Could not read image '{uf.filename}': {exc}")
        if not pil_pages:
            raise HTTPException(status_code=400, detail="No valid images uploaded.")
        stem = re.sub(r"[^A-Za-z0-9._-]", "_", Path(uploads[0].filename or "college").stem)
        fname = f"{stem}_{int(time.time())}.pdf"
        dest_path = dest_dir / fname
        pil_pages[0].save(dest_path, "PDF", resolution=150.0, save_all=True, append_images=pil_pages[1:])

    try:
        row = await run_in_threadpool(extract_college_pdf, dest_path, user_id=user["id"], file_name=fname)
        return {"ok": True, "record": row}
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"College Model extraction failed: {err}")


@router.post("/college-model/{record_id}/push-zoho")
async def push_college_model_zoho(
    record_id: int,
    user_and_key=Depends(require_user),
):
    from backend.services.college_zoho_sync import push_college_to_zoho

    try:
        return await run_in_threadpool(push_college_to_zoho, record_id)
    except ValueError as err:
        raise HTTPException(status_code=404, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Zoho push failed: {err}")


@router.post("/college-model/{record_id}/retry")
async def retry_college_model_record(
    record_id: int,
    user_and_key=Depends(require_user),
):
    from backend.services.college_workdrive import retry_college_extraction

    user, _ = user_and_key
    try:
        return await run_in_threadpool(retry_college_extraction, record_id, user["id"])
    except ValueError as err:
        raise HTTPException(status_code=404, detail=str(err))
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Retry failed: {err}")
