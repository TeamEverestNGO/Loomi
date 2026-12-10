"""Dynamic Zoho Extractions (Skills & Agents) API endpoints."""
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from backend.deps import get_current_user, require_user
from backend.services import pipeline_runner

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


@router.post("/college-model/sync")
async def sync_college_model_workdrive(
    req: CollegeWorkdriveSyncRequest,
    user_and_key=Depends(require_user),
):
    from backend.services.college_workdrive import DEFAULT_WORKDRIVE_FOLDER_URL, sync_college_workdrive
    user, _ = user_and_key
    url = (req.folder_url or DEFAULT_WORKDRIVE_FOLDER_URL).strip()
    try:
        return await run_in_threadpool(sync_college_workdrive, url, user_id=user["id"])
    except Exception as err:
        raise HTTPException(status_code=400, detail=str(err))


@router.post("/college-model/upload")
async def upload_college_model_pdf(
    file: UploadFile = File(...),
    user_and_key=Depends(require_user),
):
    from pathlib import Path
    import re
    from backend.services.college_workdrive import DOWNLOAD_DIR, extract_college_pdf

    user, _ = user_and_key
    fname = file.filename or "college_interview.pdf"
    safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", fname)
    dest_dir = DOWNLOAD_DIR / "uploads"
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_path = dest_dir / safe_name
    raw = await file.read()
    dest_path.write_bytes(raw)
    try:
        row = await run_in_threadpool(extract_college_pdf, dest_path, user_id=user["id"], file_name=fname)
        return {"ok": True, "record": row}
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"College Model extraction failed: {err}")
