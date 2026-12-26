"""External developer API endpoints (/v1/models, /v1/skills, /v1/chat/completions, /v1/ocr, /v1/ocr/multi)."""
import time
from typing import Any, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from openai import OpenAI
from pydantic import BaseModel, ConfigDict

import db
from backend.config import OLLAMA_PROMPT_MODEL, OLLAMA_URL, load_models
from backend.deps import get_current_user, require_user
from backend.services.llm_client import list_text_models, resolve_prompt_target
from backend.services.ocr_engine import execute_ocr_multi_upload, execute_ocr_upload

router = APIRouter(tags=["v1"])


def _can_access_skill(skill: Optional[dict], user: Optional[dict]) -> bool:
    if not skill:
        return False
    if skill.get("user_id") is None:
        return True
    if not user:
        return False
    return skill.get("user_id") == user["id"] or user.get("role") == "admin"


def _find_skill(ref: Optional[str], user: Optional[dict]) -> Optional[dict]:
    raw = (ref or "").strip()
    if not raw:
        return None
    if raw.startswith("skill:") or raw.isdigit():
        try:
            sid = int(raw.split(":", 1)[1] if ":" in raw else raw)
            s = db.get_skilled_model(sid)
            return s if _can_access_skill(s, user) else None
        except ValueError:
            return None
    if user:
        needle = raw.lower()
        for s in db.list_skilled_models(user["id"]):
            if str(s.get("name") or "").strip().lower() == needle:
                return s
    return None


def _resolve_v1_target(
    request: Request,
    model: Optional[str],
    skill: Optional[str],
    text_model: Optional[str],
    prompt: Optional[str],
    user: Optional[dict],
) -> tuple[str, Optional[str], Optional[str], Optional[dict]]:
    """Resolve (ocr_model, resolved_text_model, effective_prompt, skill_row) from form or query params."""
    qp = request.query_params
    model_val = (model or qp.get("model") or "").strip()
    skill_val = (skill or qp.get("skill") or "").strip()
    tm_val = (text_model or qp.get("text_model") or "").strip()
    prompt_val = prompt if prompt is not None else qp.get("prompt")

    ocr_models = load_models()
    resolved_skill = None
    resolved_tm: Optional[str] = tm_val or None
    ocr_model = "chandra"

    if skill_val:
        resolved_skill = _find_skill(skill_val, user)
        if not resolved_skill:
            raise HTTPException(status_code=404, detail=f"Skill '{skill_val}' not found")
        resolved_tm = f"skill:{resolved_skill['id']}"
        ocr_model = model_val if model_val in ocr_models else "chandra"
    elif tm_val.startswith("skill:"):
        resolved_skill = _find_skill(tm_val, user)
        if not resolved_skill:
            raise HTTPException(status_code=404, detail=f"Skill '{tm_val}' not found")
        resolved_tm = f"skill:{resolved_skill['id']}"
        ocr_model = model_val if model_val in ocr_models else "chandra"
    elif model_val:
        if model_val in ocr_models:
            ocr_model = model_val
        else:
            resolved_skill = _find_skill(model_val, user)
            if resolved_skill:
                resolved_tm = f"skill:{resolved_skill['id']}"
            elif model_val.startswith("skill:"):
                raise HTTPException(status_code=404, detail=f"Skill '{model_val}' not found")
            else:
                ocr_model = model_val

    return ocr_model, resolved_tm, prompt_val, resolved_skill


@router.get("/v1/models")
@router.get("/api/v1/models")
def v1_models(user_and_key=Depends(get_current_user)):
    """OpenAI-compatible models list, including OCR models, text models, and accessible skills."""
    user, _ = user_and_key
    models = load_models()
    seen: set[str] = set()
    data = []
    for m in models.values():
        seen.add(m["id"])
        data.append(
            {
                "id": m["id"],
                "object": "model",
                "created": 1700000000,
                "owned_by": "chandra-ocr",
                "permission": [],
                "root": m["id"],
                "parent": None,
            }
        )
    for tm in list_text_models(user):
        tid = tm.get("id")
        if not tid or tid in seen:
            continue
        seen.add(tid)
        data.append(
            {
                "id": tid,
                "object": "model",
                "created": 1700000000,
                "owned_by": tm.get("provider") or "ollama",
                "permission": [],
                "root": tid,
                "parent": None,
            }
        )
    if user:
        for s in db.list_skilled_models(user["id"]):
            data.append(
                {
                    "id": f"skill:{s['id']}",
                    "name": s["name"],
                    "object": "model",
                    "created": 1700000000,
                    "owned_by": s.get("username") or "user",
                    "permission": [],
                    "root": s.get("base_model") or "chandra",
                    "parent": None,
                }
            )
    return {"object": "list", "data": data}


class ChatCompletionRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    model: Optional[str] = None
    messages: list[dict[str, Any]]
    temperature: Optional[float] = None
    max_tokens: Optional[int] = None
    stream: bool = False


def _resolve_chat_backend(
    model_name: Optional[str], user: dict
) -> tuple[OpenAI, str, str, bool, bool]:
    """Return (OpenAI client, upstream model id, system prefix, is_cloud, is_ollama)."""
    requested = (model_name or "").strip() or OLLAMA_PROMPT_MODEL
    ocr_models = load_models()
    if requested in ocr_models:
        m = ocr_models[requested]
        return OpenAI(base_url=m["url"], api_key="none", timeout=180), m["model"], "", False, False

    target = resolve_prompt_target(requested, False, user)
    chosen = target["chosen"]
    cloud_cfg = target.get("cloud_cfg")
    is_cloud = bool(target.get("is_cloud"))

    sys_parts = []
    if target.get("skill_prompt"):
        sys_parts.append(target["skill_prompt"])
    if target.get("knowledge"):
        sys_parts.append(f"Reference knowledge:\n{target['knowledge']}")
    system_prefix = "\n\n".join(sys_parts)

    if cloud_cfg and (cloud_cfg.get("endpoint_url") or "").strip():
        client = OpenAI(
            base_url=cloud_cfg["endpoint_url"].strip(),
            api_key=(cloud_cfg.get("api_key") or "none").strip() or "none",
            timeout=180,
        )
        return client, chosen, system_prefix, is_cloud, False

    client = OpenAI(base_url=f"{OLLAMA_URL}/v1", api_key="ollama", timeout=180)
    return client, chosen, system_prefix, is_cloud, True


def _record_chat_usage(
    user: dict,
    key: Optional[dict],
    model: str,
    prompt_tokens: int,
    completion_tokens: int,
    took: float,
    reply_text: str,
    is_cloud: bool,
) -> None:
    total = prompt_tokens + completion_tokens
    if is_cloud and total > 0:
        db.increment_user_cloud_usage(user["id"], total)
    if key and key.get("id"):
        db.record_extraction(
            user_id=user["id"],
            api_key_id=key["id"],
            filename="chat/completions",
            model=model,
            method="chat-api",
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            took_seconds=took,
            text=reply_text,
        )


@router.post("/v1/chat/completions")
@router.post("/api/v1/chat/completions")
def chat_completions(
    req: ChatCompletionRequest,
    user_and_key=Depends(require_user),
):
    """OpenAI-compatible chat completions endpoint backed by Ollama, cloud models, skills, and Dots."""
    user, key = user_and_key
    if not req.messages:
        raise HTTPException(status_code=400, detail="messages must be a non-empty list")

    client, upstream_model, system_prefix, is_cloud, is_ollama = _resolve_chat_backend(req.model, user)
    messages = list(req.messages)
    if system_prefix:
        messages.insert(0, {"role": "system", "content": system_prefix})

    kwargs: dict[str, Any] = {
        "model": upstream_model,
        "messages": messages,
        "stream": req.stream,
    }
    if req.temperature is not None:
        kwargs["temperature"] = req.temperature
    if req.max_tokens is not None:
        kwargs["max_tokens"] = req.max_tokens
    extra_body: dict[str, Any] = {}
    if req.model_extra:
        for k, v in req.model_extra.items():
            if v is None or k in kwargs:
                continue
            if k == "think":
                extra_body["think"] = v
            else:
                kwargs[k] = v
    if is_ollama and "reasoning_effort" not in kwargs and "think" not in extra_body:
        kwargs["reasoning_effort"] = "none"
    if extra_body:
        kwargs["extra_body"] = extra_body

    t0 = time.time()
    if req.stream:
        kwargs.setdefault("stream_options", {"include_usage": True})
        try:
            stream_resp = client.chat.completions.create(**kwargs)
        except Exception as err:
            raise HTTPException(status_code=502, detail=f"Upstream LLM error: {err}")

        def _event_stream():
            chunks_text: list[str] = []
            p_tok = 0
            c_tok = 0
            try:
                for chunk in stream_resp:
                    if chunk.choices and chunk.choices[0].delta and chunk.choices[0].delta.content:
                        chunks_text.append(chunk.choices[0].delta.content)
                    if getattr(chunk, "usage", None):
                        p_tok = int(chunk.usage.prompt_tokens or 0)
                        c_tok = int(chunk.usage.completion_tokens or 0)
                    yield f"data: {chunk.model_dump_json()}\n\n"
                yield "data: [DONE]\n\n"
            finally:
                _record_chat_usage(
                    user, key, upstream_model, p_tok, c_tok, time.time() - t0, "".join(chunks_text), is_cloud
                )

        return StreamingResponse(_event_stream(), media_type="text/event-stream")

    try:
        resp = client.chat.completions.create(**kwargs)
    except Exception as err:
        raise HTTPException(status_code=502, detail=f"Upstream LLM error: {err}")

    usage = resp.usage
    p_tok = int(usage.prompt_tokens or 0) if usage else 0
    c_tok = int(usage.completion_tokens or 0) if usage else 0
    reply_text = (resp.choices[0].message.content or "") if resp.choices else ""
    if resp.choices and not reply_text and not getattr(resp.choices[0].message, "tool_calls", None):
        msg = resp.choices[0].message
        has_reasoning = bool(getattr(msg, "reasoning", None) or getattr(msg, "reasoning_content", None) or (msg.model_extra or {}).get("reasoning"))
        print(
            f"[v1:chat] empty content from {upstream_model} "
            f"(finish={resp.choices[0].finish_reason}, has_reasoning={has_reasoning}, completion_tokens={c_tok})",
            flush=True,
        )
    _record_chat_usage(user, key, upstream_model, p_tok, c_tok, time.time() - t0, reply_text, is_cloud)
    return resp.model_dump()


@router.get("/v1/skills")
@router.get("/api/v1/skills")
def v1_skills(user_and_key=Depends(require_user)):
    """List skilled models available to the authenticated API key or user."""
    user, _ = user_and_key
    return [
        {
            "id": s["id"],
            "model_id": f"skill:{s['id']}",
            "name": s["name"],
            "base_model": s["base_model"],
            "web_search_default": bool(s.get("web_search_default")),
        }
        for s in db.list_skilled_models(user["id"])
    ]


@router.post("/v1/ocr")
@router.post("/api/v1/ocr")
def external_ocr_endpoint(
    request: Request,
    file: UploadFile = File(...),
    model: Optional[str] = Form(None),
    skill: Optional[str] = Form(None),
    text_model: Optional[str] = Form(None),
    format: Optional[str] = Form(None),
    prompt: Optional[str] = Form(None),
    user_and_key=Depends(get_current_user),
):
    """Standard OCR API for external integrations (cURL, mobile apps, n8n, Python). Supports skills."""
    user, key = user_and_key
    ocr_model, resolved_tm, eff_prompt, skill_row = _resolve_v1_target(
        request, model, skill, text_model, prompt, user
    )
    try:
        res = execute_ocr_upload(
            file,
            ocr_model,
            user,
            key,
            method="vllm-api",
            custom_prompt=eff_prompt,
            text_model=resolved_tm,
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"OCR execution failed: {e}")

    out = {
        "id": f"ext-{res['ext_id']}",
        "filename": res["filename"],
        "model": f"skill:{skill_row['id']}" if skill_row else res["model"],
        "text": res["text"],
        "took": res["took"],
        "usage": {
            "prompt_tokens": res["prompt_tokens"],
            "completion_tokens": res["completion_tokens"],
            "total_tokens": res["total_tokens"],
        },
    }
    if skill_row:
        out["skill"] = {"id": skill_row["id"], "name": skill_row["name"]}
    return out


@router.post("/v1/ocr/multi")
@router.post("/api/v1/ocr/multi")
def external_ocr_multi_endpoint(
    request: Request,
    files: list[UploadFile] = File(...),
    model: Optional[str] = Form(None),
    skill: Optional[str] = Form(None),
    text_model: Optional[str] = Form(None),
    prompt: Optional[str] = Form(None),
    user_and_key=Depends(get_current_user),
):
    """Multi-file OCR API supporting batch uploads and skilled models."""
    user, key = user_and_key
    ocr_model, resolved_tm, eff_prompt, skill_row = _resolve_v1_target(
        request, model, skill, text_model, prompt, user
    )
    try:
        res = execute_ocr_multi_upload(
            files,
            ocr_model,
            user,
            key,
            custom_prompt=eff_prompt,
            text_model=resolved_tm,
            base_method="vllm-api-multi" if len(files) > 1 else "vllm-api",
        )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"OCR execution failed: {e}")

    out = {
        "id": f"ext-{res['ext_id']}",
        "filename": res["filename"],
        "model": f"skill:{skill_row['id']}" if skill_row else res["model"],
        "text": res["text"],
        "took": res["took"],
        "usage": {
            "prompt_tokens": res["prompt_tokens"],
            "completion_tokens": res["completion_tokens"],
            "total_tokens": res["total_tokens"],
        },
    }
    if skill_row:
        out["skill"] = {"id": skill_row["id"], "name": skill_row["name"]}
    return out
