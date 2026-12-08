"""Rebuild follow-up chat context (history + tool memory) from saved records, server-side."""
from typing import Optional

_MAX_TURNS = 14
_MAX_USER_CHARS = 1500
_MAX_ASSISTANT_CHARS = 2500
_CREATE_TOOLS = {"copy-design", "create-design", "get-create-design-async-job"}


def _clip(text: str, limit: int) -> str:
    text = (text or "").strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


def build_history(ext: dict) -> list[dict]:
    """Prior turns for this saved chat. Includes the very first exchange of a text chat,
    which lives on the extraction record rather than in chat_messages."""
    turns: list[dict] = []
    if ext.get("method") in ("text-chat", "web-answer"):
        if (ext.get("prompt") or "").strip():
            turns.append({"role": "user", "text": _clip(ext["prompt"], _MAX_USER_CHARS)})
        if (ext.get("text") or "").strip():
            turns.append({"role": "assistant", "text": _clip(ext["text"], _MAX_ASSISTANT_CHARS)})
    for m in ext.get("messages") or []:
        role = m.get("role")
        text = (m.get("text") or "").strip()
        if role not in ("user", "assistant") or not text:
            continue
        turns.append({"role": role, "text": _clip(text, _MAX_USER_CHARS if role == "user" else _MAX_ASSISTANT_CHARS)})
    return turns[-_MAX_TURNS:]


def build_tool_memory(ext: dict) -> str:
    """Summarise design IDs, open edit transactions and uploaded media from earlier tool calls."""
    sources: list[dict] = list((ext.get("meta") or {}).get("sources") or [])
    for m in ext.get("messages") or []:
        if m.get("role") == "assistant":
            sources.extend(m.get("sources") or [])

    designs: dict[str, dict] = {}
    open_txn: Optional[str] = None
    media: list[str] = []
    for s in sources:
        tool = s.get("tool") or ""
        for ref in s.get("design_refs") or []:
            d = designs.setdefault(ref["id"], {"title": "", "created": False})
            d["title"] = ref.get("title") or d["title"]
            if tool in _CREATE_TOOLS:
                d["created"] = True
        txn = s.get("txn")
        fin = (s.get("finalize") or "").lower()
        if txn:
            if fin in ("commit", "cancel"):
                if open_txn == txn:
                    open_txn = None
            else:
                open_txn = txn
        if s.get("media_id"):
            media.append(str(s["media_id"]))

    lines: list[str] = []
    for did, d in list(designs.items())[-6:]:
        how = "created/copied in this chat" if d["created"] else "read in this chat"
        lines.append(f"- Canva design {did}" + (f" “{d['title']}”" if d["title"] else "") + f" ({how})")
    if open_txn:
        lines.append(
            f"- Edit transaction {open_txn} may still be OPEN (not committed). Continue it, and commit only after the user approves."
        )
    if media:
        lines.append("- Uploaded Canva media_ids: " + ", ".join(media[-5:]))
    return "\n".join(lines)
