"""OCR upload orchestration for single and multi-file extraction requests."""
from concurrent.futures import ThreadPoolExecutor
import tempfile
import time
from pathlib import Path
from typing import Optional

from fastapi import HTTPException, UploadFile

import db
from backend.config import CHANDRA_FALLBACK_PROMPT, DEFAULT_PROMPT, load_models
from backend.services.image_prep import expand_upload_paths
from backend.services.llm_client import (
    apply_user_prompt,
    is_online,
    list_text_models,
    resolve_effective_mcp_ids,
    resolve_prompt_target,
    run_direct,
    run_direct_vision,
)
from backend.services.progress import emit_progress, finish_progress, get_progress

__all__ = [
    "execute_ocr_upload",
    "execute_ocr_multi_upload",
    "apply_user_prompt",
    "is_online",
    "list_text_models",
    "emit_progress",
    "finish_progress",
    "get_progress",
]


def _skill_has_mcp(text_model: Optional[str], user: Optional[dict] = None) -> bool:
    if not text_model or not str(text_model).strip().startswith("skill:"):
        return False
    try:
        cfg = resolve_prompt_target(text_model, False, user)
        return bool(resolve_effective_mcp_ids(cfg, user))
    except Exception:
        return False


def execute_ocr_upload(
    file: UploadFile,
    model_id: Optional[str],
    user: Optional[dict],
    key: Optional[dict],
    method: str,
    custom_prompt: Optional[str] = None,
    text_model: Optional[str] = None,
    progress_id: Optional[str] = None,
    mcp_ids: Optional[list[int]] = None,
) -> dict:
    """Run OCR on an uploaded file, record metrics in SQLite, and return the result payload."""
    t0 = time.time()
    models = load_models()
    m = models.get(model_id or "chandra") or models.get("chandra") or next(iter(models.values()))

    user_q = (custom_prompt or "").strip()
    is_skill = bool(text_model and str(text_model).strip().startswith("skill:"))
    has_mcp = bool(mcp_ids) or _skill_has_mcp(text_model, user)

    try:
        emit_progress(progress_id, f"Preparing {file.filename or 'uploaded file'} for extraction.")
        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp = Path(tmp_dir)
            raw_bytes = file.file.read()
            paths, prep_errors = expand_upload_paths([(file.filename or "upload", raw_bytes)], tmp)
            if not paths:
                raise ValueError("; ".join(prep_errors) or "Could not read uploaded file")
            if len(paths) > 1:
                emit_progress(progress_id, f"Rendered {len(paths)} PDF page(s) from {file.filename}.")

            vision_res = (
                run_direct_vision(paths, user_q, text_model=text_model, user=user, progress_id=progress_id)
                if ((user_q or is_skill) and not has_mcp)
                else None
            )
            if vision_res:
                text, prompt_tokens, completion_tokens, _ = vision_res
                method = f"{method}+vision-skill" if is_skill else f"{method}+vision"
            else:
                default_prompt = m.get("prompt") or (CHANDRA_FALLBACK_PROMPT if m.get("kind") == "chandra" else DEFAULT_PROMPT)
                parts: list[str] = []
                prompt_tokens = 0
                completion_tokens = 0
                for idx, (lbl, p) in enumerate(paths, start=1):
                    emit_progress(progress_id, f"Reading {lbl} ({idx}/{len(paths)}) with {m.get('label', m['id'])}.")
                    txt, p_tok, c_tok = run_direct(m, p, default_prompt)
                    prompt_tokens += p_tok
                    completion_tokens += c_tok
                    parts.append(f"## {lbl}\n\n{txt}" if len(paths) > 1 else txt)
                text = "\n\n---\n\n".join(parts)
                if (user_q or is_skill or has_mcp) and text:
                    emit_progress(progress_id, "Running MCP connectors & formatting extracted text." if has_mcp else "Formatting extracted text with selected model.")
                    effective_q = user_q or "Apply your skill instructions, knowledge base, and connected MCP tools to extract and process this content."
                    text, f_in, f_out, _, _ = apply_user_prompt(text, effective_q, text_model=text_model, user=user, mcp_ids=mcp_ids, progress_id=progress_id)
                    prompt_tokens += f_in
                    completion_tokens += f_out
                    method = f"{method}+skill" if is_skill and not user_q else f"{method}+prompt"
    finally:
        finish_progress(progress_id)

    elapsed = round(time.time() - t0, 2)
    ext_id = db.record_extraction(
        user_id=user["id"] if user else None,
        api_key_id=key["id"] if key else None,
        filename=file.filename or "upload",
        model=m["id"],
        method=method,
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        took_seconds=elapsed,
        text=text,
        prompt=user_q,
    )

    return {
        "ext_id": ext_id,
        "filename": file.filename,
        "model": m["id"],
        "method": method,
        "text": text,
        "took": elapsed,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": prompt_tokens + completion_tokens,
    }


def execute_ocr_multi_upload(
    files: list[UploadFile],
    model_id: Optional[str],
    user: Optional[dict],
    key: Optional[dict],
    custom_prompt: Optional[str] = None,
    text_model: Optional[str] = None,
    extraction_id: Optional[int] = None,
    progress_id: Optional[str] = None,
    base_method: Optional[str] = None,
    mcp_ids: Optional[list[int]] = None,
) -> dict:
    """Run OCR on 1 or more uploaded files in one chat, optionally appending to an existing extraction."""
    if extraction_id:
        ext = db.get_extraction_by_id(extraction_id)
        if not ext or not (user and (ext.get("user_id") == user["id"] or user.get("role") == "admin")):
            raise HTTPException(status_code=404, detail="Conversation not found.")
    t0 = time.time()
    models = load_models()
    m = models.get(model_id or "chandra") or models.get("chandra") or next(iter(models.values()))
    default_prompt = m.get("prompt") or (CHANDRA_FALLBACK_PROMPT if m.get("kind") == "chandra" else DEFAULT_PROMPT)

    items = [(Path(f.filename or f"file-{i + 1}").name, f.file.read()) for i, f in enumerate(files)]
    if not items:
        raise HTTPException(status_code=400, detail="No files provided")

    user_q = (custom_prompt or "").strip()
    is_skill = bool(text_model and str(text_model).strip().startswith("skill:"))
    has_mcp = bool(mcp_ids) or _skill_has_mcp(text_model, user)
    display_name = items[0][0] if len(items) == 1 else f"{items[0][0]} (+{len(items) - 1} more)"
    method = base_method or ("vllm-multi" if len(items) > 1 else "vllm-direct")

    try:
        emit_progress(progress_id, f"Preparing {len(items)} uploaded file(s) for extraction.")
        with tempfile.TemporaryDirectory() as tmp_dir:
            tmp = Path(tmp_dir)
            paths, prep_errors = expand_upload_paths(items, tmp)
            if not paths:
                raise ValueError("; ".join(prep_errors) or "No readable images or PDFs provided")
            if len(paths) != len(items):
                emit_progress(progress_id, f"Prepared {len(paths)} image page(s) across uploads.")

            vision_res = (
                run_direct_vision(paths, user_q, text_model=text_model, user=user, progress_id=progress_id)
                if ((user_q or is_skill) and not has_mcp)
                else None
            )
            if vision_res:
                text, prompt_tokens, completion_tokens, _ = vision_res
                if prep_errors:
                    text = text + "\n\n---\n\n_Skipped unreadable file(s): " + "; ".join(prep_errors) + "_"
                method = f"{method}+vision-skill" if is_skill else f"{method}+vision"
                results = [(fname, "", 0, 0, None) for fname, _ in paths]
            else:
                emit_progress(progress_id, f"Running {m.get('label', m['id'])} OCR across {len(paths)} file(s).")

                def _run_one(pair):
                    fname, p = pair
                    try:
                        emit_progress(progress_id, f"Reading {fname} with {m.get('label', m['id'])}.")
                        t_f = time.time()
                        txt, p_tok, c_tok = run_direct(m, p, default_prompt)
                        emit_progress(progress_id, f"Finished OCR for {fname} ({time.time() - t_f:.1f}s).")
                        return fname, txt, p_tok, c_tok, None
                    except Exception as err:
                        print(f"[ocr:{m['id']}] File '{fname}' failed: {err}", flush=True)
                        db.log_error(
                            "ocr:file",
                            str(err),
                            user_id=user.get("id") if user else None,
                            endpoint="/api/ocr/multi",
                            filename=str(fname),
                            model=str(m["id"]),
                            status_code=500,
                        )
                        emit_progress(progress_id, f"Skipped unreadable file: {fname}.")
                        return fname, "", 0, 0, str(err)

                if len(paths) == 1:
                    results = [_run_one(paths[0])]
                else:
                    with ThreadPoolExecutor(max_workers=min(3, len(paths))) as pool:
                        results = list(pool.map(_run_one, paths))

                ok_results = [r for r in results if not r[4]]
                if not ok_results:
                    raise ValueError(results[0][4] or "; ".join(prep_errors) or "All files failed OCR")

                prompt_tokens = sum(r[2] for r in ok_results)
                completion_tokens = sum(r[3] for r in ok_results)
                if len(results) == 1 and not prep_errors:
                    text = results[0][1]
                else:
                    sections = [
                        f"## File {i + 1}: {fname}\n\n" + (f"_Could not read this file: {err}_" if err else txt)
                        for i, (fname, txt, _, _, err) in enumerate(results)
                    ]
                    for perr in prep_errors:
                        sections.append(f"_Skipped file: {perr}_")
                    text = "\n\n---\n\n".join(sections)

                if (user_q or is_skill or has_mcp) and text:
                    emit_progress(progress_id, "Running MCP connectors & formatting response." if has_mcp else "Applying skill and formatting final response.")
                    effective_q = user_q or "Apply your skill instructions, knowledge base, and connected MCP tools to extract and format this content."
                    text, f_in, f_out, _, _ = apply_user_prompt(text, effective_q, text_model=text_model, user=user, mcp_ids=mcp_ids, progress_id=progress_id)
                    prompt_tokens += f_in
                    completion_tokens += f_out
                    method = f"{method}+skill" if is_skill and not user_q else f"{method}+prompt"
    finally:
        finish_progress(progress_id)

    elapsed = round(time.time() - t0, 2)
    total_tokens = prompt_tokens + completion_tokens

    if extraction_id:
        file_list = ", ".join(r[0] for r in results)
        user_msg = f"Extracted {len(results)} file(s): {file_list}" + (f"\n\n{user_q}" if user_q else "")
        db.add_chat_message(extraction_id, "user", user_msg)
        db.add_chat_message(extraction_id, "assistant", text, model=m["id"], tokens=total_tokens, took=elapsed)
        ext_id = extraction_id
    else:
        ext_id = db.record_extraction(
            user_id=user["id"] if user else None,
            api_key_id=key["id"] if key else None,
            filename=display_name,
            model=m["id"],
            method=method,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            took_seconds=elapsed,
            text=text,
            prompt=user_q,
        )

    return {
        "ext_id": ext_id,
        "filename": display_name,
        "model": m["id"],
        "method": method,
        "text": text,
        "took": elapsed,
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": total_tokens,
    }
