"""In-memory live step progress tracker for active OCR extractions."""
import threading
import time
from typing import Optional

_progress_lock = threading.Lock()
_progress_store: dict[str, dict] = {}


def emit_progress(progress_id: Optional[str], message: str | dict) -> None:
    """Append a human-readable progress step (string or structured row) for an active request."""
    if not progress_id or not message:
        return
    now = time.time()
    with _progress_lock:
        stale = [k for k, v in _progress_store.items() if now - v.get("ts", now) > 600]
        for k in stale:
            _progress_store.pop(k, None)
        entry = _progress_store.setdefault(progress_id, {"steps": [], "done": False, "ts": now})
        entry["ts"] = now
        if not entry["steps"] or entry["steps"][-1] != message:
            entry["steps"].append(message)


def update_last_progress(progress_id: Optional[str], message: str | dict) -> None:
    """Replace the most recent progress step (e.g. to attach discovered titles) or append if empty."""
    if not progress_id or not message:
        return
    with _progress_lock:
        entry = _progress_store.get(progress_id)
        if not entry or not entry["steps"]:
            emit_progress_unlocked = _progress_store.setdefault(progress_id, {"steps": [], "done": False, "ts": time.time()})
            emit_progress_unlocked["steps"].append(message)
            return
        entry["ts"] = time.time()
        entry["steps"][-1] = message


def set_progress_result(progress_id: Optional[str], result: Optional[dict] = None, error: Optional[str] = None) -> None:
    """Attach final result or error to a progress entry before marking it done."""
    if not progress_id:
        return
    with _progress_lock:
        entry = _progress_store.setdefault(progress_id, {"steps": [], "done": False, "ts": time.time()})
        entry["ts"] = time.time()
        if result is not None:
            entry["result"] = result
        if error is not None:
            entry["error"] = error


def finish_progress(progress_id: Optional[str]) -> None:
    """Mark a progress log complete."""
    if not progress_id:
        return
    with _progress_lock:
        if progress_id in _progress_store:
            _progress_store[progress_id]["done"] = True
            _progress_store[progress_id]["ts"] = time.time()


def get_progress(progress_id: str) -> dict:
    """Return accumulated steps, completion status, and optional result/error for a progress_id."""
    with _progress_lock:
        entry = _progress_store.get(progress_id)
        if not entry:
            return {"steps": [], "done": False}
        out = {"steps": list(entry["steps"]), "done": bool(entry["done"])}
        if "result" in entry:
            out["result"] = entry["result"]
        if "error" in entry:
            out["error"] = entry["error"]
        return out
