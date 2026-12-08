"""Audio transcription engine using faster-whisper (English & Tamil)."""
import os
import tempfile
import time
from pathlib import Path
from typing import Optional

from fastapi import UploadFile
from faster_whisper import WhisperModel

import db
from backend.services.ocr_engine import apply_user_prompt

AUDIO_MODELS = [
    {"id": "large-v3-turbo", "label": "Whisper Large v3 Turbo (Fast EN + TA)", "repo": "deepdml/faster-whisper-large-v3-turbo-ct2"},
    {"id": "large-v3", "label": "Whisper Large v3 (Max Accuracy EN + TA)", "repo": "Systran/faster-whisper-large-v3"},
    {"id": "medium", "label": "Whisper Medium", "repo": "Systran/faster-whisper-medium"},
]
_MODEL_REPOS = {m["id"]: m["repo"] for m in AUDIO_MODELS}
_CACHE: dict[str, WhisperModel] = {}


def get_whisper_model(model_id: str) -> tuple[str, WhisperModel]:
    mid = model_id if model_id in _MODEL_REPOS else "large-v3-turbo"
    if mid not in _CACHE:
        repo = _MODEL_REPOS[mid]
        threads = min(12, os.cpu_count() or 4)
        print(f"[audio] Loading Whisper model '{mid}' ({repo}) on CPU int8 (threads={threads})...", flush=True)
        _CACHE[mid] = WhisperModel(repo, device="cpu", compute_type="int8", cpu_threads=threads)
    return mid, _CACHE[mid]


def _fmt_ts(sec: float) -> str:
    m, s = divmod(max(0, int(sec)), 60)
    h, m = divmod(m, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def _transcribe_single_bytes(
    raw_bytes: bytes,
    filename: str,
    model: WhisperModel,
    lang_arg: Optional[str],
) -> tuple[str, list[str], str, float]:
    """Transcribe one audio/MP4 payload and return (transcript, lines, detected_lang, duration)."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        src = Path(tmp_dir) / (Path(filename or "audio.wav").name or "audio.wav")
        src.write_bytes(raw_bytes)

        try:
            segments, info = model.transcribe(
                str(src),
                language=lang_arg,
                beam_size=2,
                vad_filter=True,
            )
            lines = [
                f"[{_fmt_ts(seg.start)} - {_fmt_ts(seg.end)}] {seg.text.strip()}"
                for seg in segments
                if seg.text and seg.text.strip()
            ]
        except Exception as e:
            msg = str(e)
            if "Invalid data" in msg or "no audio" in msg.lower() or "stream" in msg.lower():
                raise ValueError(f"Could not decode audio track from '{src.name}': {msg}") from e
            raise

    detected = getattr(info, "language", lang_arg or "unknown")
    duration = round(float(getattr(info, "duration", 0.0) or 0.0), 1)
    transcript = "\n".join(lines).strip() or "_No speech detected in this audio._"
    return transcript, lines, detected, duration


def transcribe_audio_multi_upload(
    files: list[UploadFile],
    model_id: Optional[str] = "large-v3-turbo",
    language: Optional[str] = None,
    user: Optional[dict] = None,
    key: Optional[dict] = None,
    custom_prompt: Optional[str] = None,
    text_model: Optional[str] = None,
    extraction_id: Optional[int] = None,
    mcp_ids: Optional[list[int]] = None,
    method: str = "audio-whisper",
) -> dict:
    """Transcribe one or multiple audio/MP4 uploads, optionally apply a prompt/skill, and persist to SQLite."""
    t0 = time.time()
    mid, model = get_whisper_model(model_id or "large-v3-turbo")
    lang = (language or "").strip().lower()
    lang_arg = None if lang in ("", "auto") else lang

    items = [(f.filename or f"audio_{i + 1}", f.file.read()) for i, f in enumerate(files)]
    display_name = items[0][0] if len(items) == 1 else f"{items[0][0]} (+{len(items) - 1} more)"

    per_file = []
    for fname, raw_bytes in items:
        transcript, lines, detected, duration = _transcribe_single_bytes(raw_bytes, fname, model, lang_arg)
        per_file.append((fname, transcript, lines, detected, duration))

    total_duration = round(sum(p[4] for p in per_file), 1)
    detected = per_file[0][3] if per_file else (lang_arg or "unknown")
    has_speech = any(p[2] for p in per_file)

    if len(per_file) == 1:
        transcript = per_file[0][1]
    else:
        transcript = "\n\n---\n\n".join(
            f"## Audio {i + 1}: {fname} ({det}, {_fmt_ts(dur)})\n\n{txt}"
            for i, (fname, txt, _, det, dur) in enumerate(per_file)
        )

    prompt_tokens = 0
    completion_tokens = max(1, len(transcript) // 4)
    output_text = transcript

    user_q = (custom_prompt or "").strip()
    is_skill = bool(text_model and str(text_model).strip().startswith("skill:"))
    if (user_q or is_skill or mcp_ids) and has_speech:
        effective_q = user_q or "Apply your skill instructions, knowledge base, and connected MCP tools to extract and format this transcript."
        analysis, f_in, f_out, _, _ = apply_user_prompt(
            f"Media transcript ({display_name}, language: {detected}, duration: {_fmt_ts(total_duration)}):\n{transcript}",
            effective_q,
            text_model=text_model,
            user=user,
            mcp_ids=mcp_ids,
        )
        prompt_tokens += f_in
        completion_tokens += f_out
        method = f"{method}+skill" if is_skill and not user_q else f"{method}+prompt"
        output_text = f"{analysis}\n\n---\n\n### Full Timestamped Transcript ({detected}, {_fmt_ts(total_duration)})\n\n{transcript}"

    elapsed = round(time.time() - t0, 2)
    total_tokens = prompt_tokens + completion_tokens
    model_label = f"whisper-{mid}"

    if extraction_id:
        ext = db.get_extraction_by_id(extraction_id)
        if not ext or not (user and (ext.get("user_id") == user["id"] or user.get("role") == "admin")):
            raise ValueError("Conversation not found.")
        file_list = ", ".join(p[0] for p in per_file)
        user_msg = f"Transcribed {len(per_file)} audio file(s): {file_list}" + (f"\n\n{user_q}" if user_q else "")
        db.add_chat_message(extraction_id, "user", user_msg)
        db.add_chat_message(extraction_id, "assistant", output_text, model=model_label, tokens=total_tokens, took=elapsed)
        ext_id = extraction_id
    else:
        ext_id = db.record_extraction(
            user_id=user["id"] if user else None,
            api_key_id=key["id"] if key else None,
            filename=display_name,
            model=model_label,
            method=method,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            took_seconds=elapsed,
            text=output_text,
            prompt=user_q,
        )

    return {
        "extraction_id": ext_id,
        "filename": display_name,
        "model": model_label,
        "language": detected,
        "duration": total_duration,
        "method": method,
        "text": output_text,
        "took": elapsed,
        "tokens": total_tokens,
    }


def transcribe_bytes(
    name: str,
    data: bytes,
    model_id: Optional[str] = "large-v3-turbo",
    language: Optional[str] = None,
) -> tuple[str, int, int]:
    """Transcribe raw audio/video bytes and return (transcript, prompt_tokens, completion_tokens)."""
    _, model = get_whisper_model(model_id or "large-v3-turbo")
    lang = (language or "").strip().lower()
    lang_arg = None if lang in ("", "auto") else lang
    transcript, _, detected, duration = _transcribe_single_bytes(data, name, model, lang_arg)
    if transcript and not transcript.startswith("_"):
        return f"**{Path(name).name}** ({detected}, {_fmt_ts(duration)})\n\n{transcript}", 0, 0
    return transcript, 0, 0


def transcribe_audio_upload(
    file: UploadFile,
    model_id: Optional[str] = "large-v3-turbo",
    language: Optional[str] = None,
    user: Optional[dict] = None,
    key: Optional[dict] = None,
    custom_prompt: Optional[str] = None,
    text_model: Optional[str] = None,
    extraction_id: Optional[int] = None,
    mcp_ids: Optional[list[int]] = None,
    method: str = "audio-whisper",
) -> dict:
    """Transcribe a single uploaded audio/MP4 file."""
    return transcribe_audio_multi_upload(
        files=[file],
        model_id=model_id,
        language=language,
        user=user,
        key=key,
        custom_prompt=custom_prompt,
        text_model=text_model,
        extraction_id=extraction_id,
        mcp_ids=mcp_ids,
        method=method,
    )


def dictate_audio_upload(
    file: UploadFile,
    model_id: Optional[str] = "large-v3-turbo",
    language: Optional[str] = None,
) -> dict:
    """Fast live-dictation transcription (plain text, no timestamps or DB record)."""
    t0 = time.time()
    mid, model = get_whisper_model(model_id or "large-v3-turbo")
    lang = (language or "").strip().lower()
    lang_arg = None if lang in ("", "auto") else lang

    with tempfile.TemporaryDirectory() as tmp_dir:
        src = Path(tmp_dir) / (Path(file.filename or "audio.webm").name or "audio.webm")
        src.write_bytes(file.file.read())

        segments, info = model.transcribe(
            str(src),
            language=lang_arg,
            beam_size=1,
            vad_filter=True,
        )
        parts = [seg.text.strip() for seg in segments if seg.text and seg.text.strip()]

    detected = getattr(info, "language", lang_arg or "unknown")
    duration = round(float(getattr(info, "duration", 0.0) or 0.0), 1)
    text = " ".join(parts).strip()
    return {
        "text": text,
        "language": detected,
        "duration": duration,
        "model": f"whisper-{mid}",
        "took": round(time.time() - t0, 2),
    }
