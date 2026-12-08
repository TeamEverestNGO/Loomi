"""Audio transcription endpoints (/api/audio-models, /api/audio, /v1/audio/transcriptions)."""
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse

from backend.deps import get_current_user
from backend.routers.v1 import _find_skill
from backend.services.mcp_client import parse_mcp_ids
from backend.services.audio_engine import (
    AUDIO_MODELS,
    dictate_audio_upload,
    transcribe_audio_multi_upload,
    transcribe_audio_upload,
)

router = APIRouter(tags=["audio"])


def _resolve_audio_skill(skill: Optional[str], text_model: Optional[str], user: Optional[dict]) -> tuple[Optional[str], Optional[dict]]:
    """Resolve optional skill name/ID or skill:<id> text_model selector for audio requests."""
    if skill and skill.strip():
        row = _find_skill(skill.strip(), user)
        if not row:
            raise HTTPException(status_code=404, detail=f"Skill '{skill.strip()}' not found")
        return f"skill:{row['id']}", row
    tm = (text_model or "").strip()
    if tm.startswith("skill:"):
        row = _find_skill(tm, user)
        if not row:
            raise HTTPException(status_code=404, detail=f"Skill '{tm}' not found")
        return f"skill:{row['id']}", row
    return (tm or None), None


@router.get("/api/audio-models")
def list_audio_models():
    return AUDIO_MODELS


@router.post("/api/audio")
def transcribe_audio_ui(
    file: UploadFile = File(...),
    model: Optional[str] = Form("large-v3"),
    language: Optional[str] = Form("auto"),
    prompt: Optional[str] = Form(None),
    text_model: Optional[str] = Form(None),
    skill: Optional[str] = Form(None),
    mcp_ids: Optional[str] = Form(None),
    extraction_id: Optional[int] = Form(None),
    user_and_key=Depends(get_current_user),
):
    user, key = user_and_key
    resolved_tm, _ = _resolve_audio_skill(skill, text_model, user)
    try:
        return transcribe_audio_upload(
            file=file,
            model_id=model,
            language=language,
            user=user,
            key=key,
            custom_prompt=prompt,
            text_model=resolved_tm,
            extraction_id=extraction_id,
            mcp_ids=parse_mcp_ids(mcp_ids),
            method="audio-whisper",
        )
    except HTTPException:
        raise
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    except Exception as e:
        err = f"Audio transcription failed: {e}"
        print(f"[audio:{model}] {err}", flush=True)
        return JSONResponse({"error": err}, status_code=500)


@router.post("/api/audio/multi")
def transcribe_audio_multi_ui(
    files: list[UploadFile] = File(...),
    model: Optional[str] = Form("large-v3"),
    language: Optional[str] = Form("auto"),
    prompt: Optional[str] = Form(None),
    text_model: Optional[str] = Form(None),
    skill: Optional[str] = Form(None),
    mcp_ids: Optional[str] = Form(None),
    extraction_id: Optional[int] = Form(None),
    user_and_key=Depends(get_current_user),
):
    user, key = user_and_key
    resolved_tm, _ = _resolve_audio_skill(skill, text_model, user)
    try:
        return transcribe_audio_multi_upload(
            files=files,
            model_id=model,
            language=language,
            user=user,
            key=key,
            custom_prompt=prompt,
            text_model=resolved_tm,
            extraction_id=extraction_id,
            mcp_ids=parse_mcp_ids(mcp_ids),
            method="audio-whisper-multi" if len(files) > 1 else "audio-whisper",
        )
    except HTTPException:
        raise
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    except Exception as e:
        err = f"Audio transcription failed: {e}"
        print(f"[audio:multi:{model}] {err}", flush=True)
        return JSONResponse({"error": err}, status_code=500)


@router.post("/api/audio/dictate")
def dictate_audio_ui(
    file: UploadFile = File(...),
    model: Optional[str] = Form("large-v3-turbo"),
    language: Optional[str] = Form("auto"),
    user_and_key=Depends(get_current_user),
):
    """Lightweight live-dictation endpoint using faster-whisper without storing a DB row."""
    try:
        return dictate_audio_upload(file=file, model_id=model, language=language)
    except HTTPException:
        raise
    except Exception as e:
        err = f"Dictation failed: {e}"
        print(f"[audio:dictate:{model}] {err}", flush=True)
        return JSONResponse({"error": err}, status_code=500)


@router.post("/v1/audio/transcriptions")
@router.post("/api/v1/audio/transcriptions")
def openai_audio_transcriptions(
    request: Request,
    file: UploadFile = File(...),
    model: Optional[str] = Form("large-v3"),
    language: Optional[str] = Form("auto"),
    prompt: Optional[str] = Form(None),
    skill: Optional[str] = Form(None),
    text_model: Optional[str] = Form(None),
    user_and_key=Depends(get_current_user),
):
    """OpenAI-compatible audio/MP4 transcription endpoint supporting skilled models (Bearer sk-chandra-...)."""
    user, key = user_and_key
    qp = request.query_params
    resolved_tm, skill_row = _resolve_audio_skill(skill or qp.get("skill"), text_model or qp.get("text_model"), user)
    try:
        res = transcribe_audio_upload(
            file=file,
            model_id=model,
            language=language,
            user=user,
            key=key,
            custom_prompt=prompt if prompt is not None else qp.get("prompt"),
            text_model=resolved_tm,
            method="audio-api",
        )
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    out = {
        "text": res["text"],
        "language": res["language"],
        "duration": res["duration"],
        "model": res["model"],
        "took": res["took"],
    }
    if skill_row:
        out["skill"] = {"id": skill_row["id"], "name": skill_row["name"]}
    return out
