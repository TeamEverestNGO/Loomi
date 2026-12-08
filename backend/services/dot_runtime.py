"""Runtime orchestration for Dots: Space Page tools, persistent memory, and HITL Approve & Run."""
import json
import time
import uuid
from typing import Optional

from fastapi import HTTPException
from openai import OpenAI
import requests

import db
from backend.config import OLLAMA_URL
from backend.services import certificate_service
from backend.services.llm_client import (
    _CANVA_CERT_TOOLS,
    _IMAGE_SEARCH_TOOL,
    _WEB_SEARCH_TOOL,
    _cert_registry_hint,
    _is_read_only_tool,
    _run_image_search_tool,
    _run_web_search_tool,
    _source_memory_fields,
    _await_canva_async_job,
    _describe_mcp_action,
    _enrich_mcp_step,
    _parse_tool_args,
    resolve_effective_mcp_ids,
    resolve_prompt_target,
)
from backend.services.mcp_client import build_llm_tools, call_mcp_tool
from backend.services.progress import emit_progress, get_progress, update_last_progress
from backend.services.web_search import search_web

_MAX_DOT_ROUNDS = 10

_SPACE_TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "dot_update_page",
            "description": "Replace the active Space Page content (and optionally its title) with clean Markdown.",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "Optional updated page title."},
                    "content": {"type": "string", "description": "Complete Markdown content for the Space Page."},
                },
                "required": ["content"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "dot_append_page",
            "description": "Append a new Markdown section, summary, or table to the end of the active Space Page.",
            "parameters": {
                "type": "object",
                "properties": {
                    "section_markdown": {"type": "string", "description": "Markdown block to append to the page."},
                },
                "required": ["section_markdown"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "dot_save_memory",
            "description": "Save a durable preference, workflow rule, or key fact into this Dot's persistent memory.",
            "parameters": {
                "type": "object",
                "properties": {
                    "note": {"type": "string", "description": "Concise bullet note to remember across conversations."},
                },
                "required": ["note"],
            },
        },
    },
]

_READ_ONLY_PREFIXES = ("search", "read", "get", "list", "fetch", "view", "describe", "check", "resolve")


def _is_mutating_tool(fn_name: str, real_tool: str, args: dict) -> bool:
    """Return True when a tool modifies a Space Page or external system and should request HITL approval."""
    if fn_name in ("dot_update_page", "dot_append_page"):
        return True
    if fn_name == "dot_save_memory":
        return False
    low = real_tool.lower().strip()
    if low == "edit-design":
        # Draft/preview edits stay fast; only final commit or delete requires approval.
        return str(args.get("finalize") or "").lower() == "commit"
    if low == "copy-design":
        return False
    if any(low.startswith(p) for p in _READ_ONLY_PREFIXES):
        return False
    return True


def _format_approval_summary(fn_name: str, real_tool: str, conn_name: str, args: dict) -> tuple[str, str]:
    if fn_name == "dot_update_page":
        title = str(args.get("title") or "").strip()
        preview = str(args.get("content") or "").strip().splitlines()[:3]
        snippet = " / ".join(p.strip() for p in preview if p.strip())[:140]
        return (
            f"Update Space Page{f' “{title}”' if title else ''}",
            snippet or "Replace Space Page Markdown content.",
        )
    if fn_name == "dot_append_page":
        preview = str(args.get("section_markdown") or "").strip().splitlines()[:2]
        snippet = " / ".join(p.strip() for p in preview if p.strip())[:140]
        return ("Append section to Space Page", snippet or "Add Markdown section to the end of this page.")
    label = real_tool.replace("-", " ").replace("_", " ").strip().title()
    return (f"{conn_name}: {label}", json.dumps(args)[:160] if args else f"Run {real_tool}")


def _build_dot_system_prompt(dot: Optional[dict], space: dict, cfg: dict, has_web: bool, has_mcp: bool) -> str:
    parts = [
        "You are an AI Coworker Dot inside Chandra Spaces.",
        f"Active Space Page Title: {space.get('title') or 'Untitled Page'} (Revision {space.get('revision') or 1})",
    ]
    if dot:
        parts.append(f"Dot Name: {dot['name']}" + (f" ({dot['role_title']})" if dot.get("role_title") else ""))
    if cfg.get("skill_prompt"):
        parts.append(cfg["skill_prompt"])
    if cfg.get("knowledge"):
        parts.append(f"Reference knowledge base:\n{cfg['knowledge']}")
    page_body = (space.get("content") or "").strip()
    parts.append(
        "Current Space Page Markdown content:\n```markdown\n" + (page_body or "(empty page)") + "\n```"
    )
    parts.append(
        "Workspace capabilities:\n"
        "- Use dot_update_page or dot_append_page when the user asks you to draft, update, summarize, or log items into this Space Page.\n"
        "- Use dot_save_memory to store lasting user preferences or rules into your persistent memory.\n"
        "- Use web_search autonomously when a question needs current/up-to-date facts or external information not present in the Space Page.\n"
        "- If Human-in-the-Loop approval is enabled, write tools pause for a 1-click 'Approve & run' card; explain clearly what you prepared."
    )
    if has_web:
        parts.append("Web search results are included in the user prompt; cite key sources concisely.")
    if has_mcp:
        parts.append("Connected MCP tools are available; call them directly when needed.")
    if (
        (dot and ("certificate" in (dot.get("name") or "").lower() or dot.get("skill_id")))
        or "certificate" in (cfg.get("display_name") or "").lower()
    ):
        parts.append(
            "Canva certificate workflow: NEVER call create-design or resize-design, never search for templates, and copy only "
            "a configured template. " + _cert_registry_hint() + " "
            "Then read-design(open_transaction=True), then edit-design(finalize='keep_open') to preview thumbnails before committing. "
            "When asked for a NEW background, colors, or a NEW human portrait: call generate-image first (fallback to web_image_search with short 2-3 word queries + upload-asset-from-url if quota-limited), "
            "then call edit-design update_fill on the background/portrait locator_id (or insert_fill + layer_element position 'back' for overlays/decorations) and recolor_element for borders."
        )
    return "\n\n".join(parts)


def run_dot_space_chat(
    space_id: int,
    message: str,
    user: dict,
    dot_id: Optional[int] = None,
    web_search: Optional[bool] = None,
    mcp_ids: Optional[list[int]] = None,
    progress_id: Optional[str] = None,
) -> dict:
    """Run one conversational Dot turn inside a Space Page, saving messages & optional HITL approval."""
    q = (message or "").strip()
    if not q:
        raise HTTPException(status_code=400, detail="Message is required")

    space = db.get_dot_space(space_id, user["id"])
    if not space:
        raise HTTPException(status_code=404, detail="Space not found")

    eff_dot_id = dot_id if dot_id is not None else space.get("dot_id")
    dot = db.get_dot(eff_dot_id, user["id"]) if eff_dot_id else None
    target_key = f"dot:{dot['id']}" if dot else None
    eff_web = bool(dot.get("web_search_default")) if web_search is None and dot else bool(web_search)

    cfg = resolve_prompt_target(target_key, eff_web, user)
    chosen = cfg["chosen"]
    cloud_cfg = cfg["cloud_cfg"]
    is_cloud = cfg["is_cloud"]
    merged_mcp = resolve_effective_mcp_ids(cfg, user, mcp_ids)
    require_approval = bool(dot.get("require_approval", True)) if dot else True

    is_cert = (
        "certificate" in (cfg.get("display_name") or "").lower()
        or "certificate" in (cfg.get("skill_prompt") or "").lower()
        or "canva" in (cfg.get("skill_prompt") or "").lower()
    )

    tools = list(_SPACE_TOOLS) + [_WEB_SEARCH_TOOL]
    dispatch: dict[str, tuple[dict, str]] = {}
    connectors: list[dict] = []
    if merged_mcp:
        connectors = db.get_mcp_connectors_by_ids(
            merged_mcp,
            user["id"],
            is_admin=user.get("role") == "admin",
        ) or []

    emit_progress(
        progress_id,
        {"primary": f"Waking {dot['name'] if dot else 'Dot'}", "secondary": space["title"][:40], "kind": "read"},
    )

    # Certificates: deterministic pipeline with an Approve & run card instead of the model tool loop.
    canva = certificate_service.find_canva_connector(connectors) if (is_cert and certificate_service.is_enabled()) else None
    if canva:
        t_cert = time.time()
        res = certificate_service.handle_message(
            q, space.get("messages") or [], cfg, canva, f"space:{space_id}", progress_id
        )
        if res is not None:
            db.add_dot_space_message(space_id, "user", q, dot_id=dot["id"] if dot else None)
            if is_cloud and not certificate_service.SPEC_MODEL and (res.in_tok + res.out_tok) > 0:
                db.increment_user_cloud_usage(user["id"], res.in_tok + res.out_tok)
            pending = None
            if res.approval:
                pending = {
                    "action_id": f"act-{uuid.uuid4().hex[:8]}",
                    "tool_name": "te_certificate",
                    "real_tool": "te_certificate_commit",
                    "connector_id": canva.get("id"),
                    "connector_name": canva.get("name", "Canva"),
                    "title": res.approval["title"],
                    "summary": res.approval["summary"],
                    "args": res.approval["args"],
                    "preview_url": res.preview_url,
                    "design_url": res.design_url,
                    "status": "pending",
                }
            steps = get_progress(progress_id).get("steps") or [] if progress_id else []
            saved_msg = db.add_dot_space_message(
                space_id=space_id,
                role="assistant",
                text=res.text,
                dot_id=dot["id"] if dot else None,
                sources=res.sources,
                steps=steps,
                pending_approval=pending,
                tokens=res.in_tok + res.out_tok,
                took=round(time.time() - t_cert, 2),
            )
            return {"message": saved_msg, "space": db.get_dot_space(space_id, user["id"])}

    if connectors:
        pref = {"canva": _CANVA_CERT_TOOLS} if is_cert else None
        mcp_tools, dispatch = build_llm_tools(connectors, preferred_tools_by_provider=pref)
        tools.extend(mcp_tools)
        if is_cert or cfg["web_search"]:
            tools.append(_IMAGE_SEARCH_TOOL)

    sources: list[dict] = []
    web_context = ""
    if cfg["web_search"]:
        emit_progress(progress_id, {"primary": "Searching the web", "secondary": q[:48], "kind": "search"})
        sources = search_web(q, max_results=5)
        if sources:
            formatted = "\n\n".join(f"[{i + 1}] {s['title']}\nURL: {s['url']}\n{s['snippet']}" for i, s in enumerate(sources))
            web_context = f"\n\nWeb search results:\n{formatted}"

    db.add_dot_space_message(space_id, "user", q, dot_id=dot["id"] if dot else None)

    sys_prompt = _build_dot_system_prompt(dot, space, cfg, has_web=bool(web_context), has_mcp=bool(dispatch))
    messages = [{"role": "system", "content": sys_prompt}]
    for m in (space.get("messages") or [])[-12:]:
        if m.get("role") in ("user", "assistant") and (m.get("text") or "").strip():
            messages.append({"role": m["role"], "content": m["text"].strip()})
    messages.append({"role": "user", "content": q + web_context if web_context else q})

    t0 = time.time()
    in_tok = 0
    out_tok = 0
    pending_approval: Optional[dict] = None
    answer = ""
    tracked_ids: set[str] = set()
    seen_calls: dict[str, str] = {}
    last_preview = {"preview_url": "", "design_url": ""}
    use_oai = bool(cloud_cfg and (cloud_cfg.get("endpoint_url") or "").strip())
    oai = (
        OpenAI(
            base_url=cloud_cfg["endpoint_url"].strip(),
            api_key=(cloud_cfg.get("api_key") or "none").strip() or "none",
            timeout=90,
        )
        if use_oai
        else None
    )

    for _ in range(_MAX_DOT_ROUNDS):
        if use_oai and oai:
            r = oai.chat.completions.create(model=chosen, temperature=0.2, messages=messages, tools=tools)
            in_tok += int(getattr(r.usage, "prompt_tokens", 0) or 0)
            out_tok += int(getattr(r.usage, "completion_tokens", 0) or 0)
            m_obj = r.choices[0].message
            raw_calls = getattr(m_obj, "tool_calls", None) or []
            tool_calls = [tc.model_dump() for tc in raw_calls]
            content_text = (m_obj.content or "").strip()
        else:
            res = requests.post(
                f"{OLLAMA_URL}/api/chat",
                json={
                    "model": chosen,
                    "stream": False,
                    "think": False,
                    "keep_alive": "30m",
                    "options": {"temperature": 0.2, "num_ctx": 65536},
                    "messages": messages,
                    "tools": tools,
                },
                timeout=300,
            )
            if res.status_code != 200:
                raise HTTPException(status_code=502, detail=f"Model '{chosen}': {res.text[:200]}")
            data = res.json()
            in_tok += int(data.get("prompt_eval_count") or 0)
            out_tok += int(data.get("eval_count") or 0)
            m_dict = data.get("message") or {}
            tool_calls = m_dict.get("tool_calls") or []
            content_text = (m_dict.get("content") or "").strip()

        if not tool_calls:
            answer = content_text
            break

        messages.append(
            {
                "role": "assistant",
                "content": content_text,
                **({"tool_calls": tool_calls} if tool_calls else {}),
            }
        )

        paused_for_hitl = False
        for tc in tool_calls:
            fn = tc.get("function") or {}
            fn_name = str(fn.get("name") or "")
            args = _parse_tool_args(fn.get("arguments"))

            # Virtual workspace tools
            if fn_name in ("dot_update_page", "dot_append_page", "dot_save_memory"):
                if require_approval and _is_mutating_tool(fn_name, fn_name, args):
                    title_lbl, summary_lbl = _format_approval_summary(fn_name, fn_name, "Space Page", args)
                    pending_approval = {
                        "action_id": f"act-{uuid.uuid4().hex[:8]}",
                        "tool_name": fn_name,
                        "real_tool": fn_name,
                        "connector_id": None,
                        "connector_name": "Space Page",
                        "title": title_lbl,
                        "summary": summary_lbl,
                        "args": args,
                        "status": "pending",
                    }
                    emit_progress(progress_id, {"primary": "Waiting for your approval", "secondary": title_lbl, "kind": "edit"})
                    paused_for_hitl = True
                    result_str = "Action paused for user Approve & run confirmation."
                elif fn_name == "dot_save_memory" and dot:
                    note = str(args.get("note") or "").strip()
                    db.append_dot_memory(dot["id"], user["id"], user.get("role") == "admin", note)
                    step = {"primary": "Saved note to Dot memory", "secondary": note[:48], "kind": "edit"}
                    emit_progress(progress_id, step)
                    sources.append({"title": f"Memory · {dot['name']}", "action": step["primary"], "detail": note[:60], "kind": "edit", "url": ""})
                    result_str = f"Saved to {dot['name']} memory: {note}"
                elif fn_name == "dot_update_page":
                    db.update_dot_space(space_id, user["id"], title=args.get("title"), content=args.get("content") or "")
                    result_str = "Space Page updated."
                elif fn_name == "dot_append_page":
                    cur_body = (db.get_dot_space(space_id, user["id"]) or {}).get("content") or ""
                    sec = str(args.get("section_markdown") or "").strip()
                    combined = f"{cur_body.rstrip()}\n\n{sec}\n" if cur_body.strip() else f"{sec}\n"
                    db.update_dot_space(space_id, user["id"], content=combined)
                    result_str = "Section appended to Space Page."
                else:
                    result_str = "No Dot assigned for memory storage."
            else:
                entry = dispatch.get(fn_name)
                if fn_name == "web_image_search":
                    result_str = _run_image_search_tool(args, sources, progress_id)
                elif fn_name == "web_search":
                    result_str = _run_web_search_tool(args, sources, progress_id)
                elif not entry:
                    result_str = f"Error: unknown tool '{fn_name}'."
                else:
                    conn, real_tool = entry
                    conn_name = conn.get("name", "MCP")
                    if require_approval and _is_mutating_tool(fn_name, real_tool, args):
                        title_lbl, summary_lbl = _format_approval_summary(fn_name, real_tool, conn_name, args)
                        pending_approval = {
                            "action_id": f"act-{uuid.uuid4().hex[:8]}",
                            "tool_name": fn_name,
                            "real_tool": real_tool,
                            "connector_id": conn.get("id"),
                            "connector_name": conn_name,
                            "title": title_lbl,
                            "summary": summary_lbl,
                            "args": args,
                            "preview_url": last_preview["preview_url"],
                            "design_url": last_preview["design_url"],
                            "status": "pending",
                        }
                        emit_progress(progress_id, {"primary": "Waiting for your approval", "secondary": title_lbl, "kind": "run"})
                        paused_for_hitl = True
                        result_str = f"External action '{real_tool}' paused for user approval."
                    else:
                        call_key = f"{fn_name}:{json.dumps(args, sort_keys=True)}"
                        read_only = _is_read_only_tool(real_tool)
                        if not read_only:
                            seen_calls.clear()  # a write makes earlier reads (read-design, thumbnails) stale
                        if read_only and call_key in seen_calls:
                            result_str = f"Already called '{real_tool}' with same arguments:\n{seen_calls[call_key][:800]}"
                        else:
                            step = _describe_mcp_action(conn_name, (conn.get("provider") or "").lower(), real_tool, args, tracked_ids, is_cert=is_cert)
                            emit_progress(progress_id, step)
                            try:
                                result_str = call_mcp_tool(conn, real_tool, args)
                            except Exception as exc:
                                result_str = f"MCP tool '{real_tool}' failed: {exc}"
                            else:
                                # (Removed: broad search-designs({}) fallback; it surfaced blank copies as "templates".)
                                result_str, step = _await_canva_async_job(conn, real_tool, args, result_str, step, progress_id, tracked_ids)
                                step = _enrich_mcp_step(step, real_tool, result_str, tracked_ids)
                                update_last_progress(progress_id, step)
                            if read_only:
                                seen_calls[call_key] = result_str
                            mem_fields = _source_memory_fields(real_tool, args, result_str)
                            if mem_fields.get("preview_url"):
                                last_preview["preview_url"] = mem_fields["preview_url"]
                            if mem_fields.get("design_url"):
                                last_preview["design_url"] = mem_fields["design_url"]
                            sources.append({
                                "title": f"MCP · {conn_name}: {step['primary']}",
                                "tool": real_tool,
                                "action": step["primary"],
                                "detail": step.get("secondary") or "",
                                "kind": step.get("kind") or "run",
                                "url": conn.get("url") or "",
                                "snippet": result_str[:220],
                                **mem_fields,
                            })

            t_msg = {"role": "tool", "content": result_str}
            if use_oai and tc.get("id"):
                t_msg["tool_call_id"] = tc["id"]
            elif not use_oai:
                t_msg["tool_name"] = fn_name
            messages.append(t_msg)

            if paused_for_hitl:
                break

        if paused_for_hitl:
            answer = content_text or f"I prepared **{pending_approval['title']}**. Review the action card below and click **Approve & run** to apply it."
            break

    if not answer and not pending_approval:
        answer = "Done."

    if is_cloud and user and (in_tok + out_tok) > 0:
        db.increment_user_cloud_usage(user["id"], in_tok + out_tok)

    elapsed = round(time.time() - t0, 2)
    steps = get_progress(progress_id).get("steps") or [] if progress_id else []
    saved_msg = db.add_dot_space_message(
        space_id=space_id,
        role="assistant",
        text=answer,
        dot_id=dot["id"] if dot else None,
        sources=sources,
        steps=steps,
        pending_approval=pending_approval,
        tokens=in_tok + out_tok,
        took=elapsed,
    )
    updated_space = db.get_dot_space(space_id, user["id"])
    return {"message": saved_msg, "space": updated_space}


def resolve_dot_approval(space_id: int, message_id: int, approved: bool, user: dict) -> dict:
    """Execute or reject a pending HITL approval card inside a Space Page."""
    space = db.get_dot_space(space_id, user["id"])
    if not space:
        raise HTTPException(status_code=404, detail="Space not found")
    msg = db.get_dot_space_message(message_id)
    if not msg or msg.get("space_id") != space_id:
        raise HTTPException(status_code=404, detail="Message not found")
    pa = msg.get("pending_approval")
    if not pa or pa.get("status") != "pending":
        raise HTTPException(status_code=400, detail="No pending approval on this message")

    pa = dict(pa)
    args = pa.get("args") or {}
    real_tool = pa.get("real_tool") or pa.get("tool_name") or ""
    sources = list(msg.get("sources") or [])
    steps = list(msg.get("steps") or [])

    if not approved:
        pa["status"] = "rejected"
        db.update_dot_space_message(message_id, pending_approval=pa)
        reply = db.add_dot_space_message(
            space_id=space_id,
            role="assistant",
            text=f"Declined **{pa.get('title') or real_tool}** — no changes were applied.",
            dot_id=space.get("dot_id"),
        )
        return {"space": db.get_dot_space(space_id, user["id"]), "reply": reply}

    result_note = ""
    if real_tool == "te_certificate_commit":
        cid = pa.get("connector_id")
        conns = db.get_mcp_connectors_by_ids([int(cid)], user["id"], is_admin=user.get("role") == "admin") if cid else []
        if not conns:
            raise HTTPException(status_code=404, detail="Canva connector not found or access denied")
        res = certificate_service.approve(args.get("job_key") or f"space:{space_id}", conns[0])
        if res.status == "error":
            raise HTTPException(status_code=502, detail=res.text[:300])
        sources.extend(res.sources)
        steps.append({"primary": "Saved & exported certificates", "secondary": pa.get("summary") or "", "kind": "edit"})
        result_note = res.text
    elif real_tool == "dot_update_page":
        db.update_dot_space(space_id, user["id"], title=args.get("title"), content=args.get("content") or "")
        result_note = "Updated the Space Page."
        steps.append({"primary": "Saved Space Page update", "secondary": args.get("title") or space["title"], "kind": "edit"})
    elif real_tool == "dot_append_page":
        cur_body = space.get("content") or ""
        sec = str(args.get("section_markdown") or "").strip()
        combined = f"{cur_body.rstrip()}\n\n{sec}\n" if cur_body.strip() else f"{sec}\n"
        db.update_dot_space(space_id, user["id"], content=combined)
        result_note = "Appended the new section to the Space Page."
        steps.append({"primary": "Appended section to Space Page", "kind": "edit"})
    else:
        cid = pa.get("connector_id")
        conns = db.get_mcp_connectors_by_ids([int(cid)], user["id"], is_admin=user.get("role") == "admin") if cid else []
        if not conns:
            raise HTTPException(status_code=404, detail="MCP connector not found or access denied")
        conn = conns[0]
        raw = call_mcp_tool(conn, real_tool, args)
        tracked: set[str] = set()
        step = _describe_mcp_action(conn.get("name", "MCP"), (conn.get("provider") or "").lower(), real_tool, args, tracked, is_cert=True)
        raw, step = _await_canva_async_job(conn, real_tool, args, raw, step, None, tracked)
        steps.append(step)
        sources.append({
            "title": f"MCP · {conn.get('name', 'MCP')}: {step['primary']}",
            "tool": real_tool,
            "action": step["primary"],
            "detail": step.get("secondary") or "",
            "kind": step.get("kind") or "run",
            "url": conn.get("url") or "",
            "snippet": raw[:220],
        })
        result_note = f"Executed **{pa.get('title') or real_tool}**.\n\n```\n{raw[:1000]}\n```"

    pa["status"] = "approved"
    db.update_dot_space_message(message_id, sources=sources, steps=steps, pending_approval=pa)
    reply = db.add_dot_space_message(
        space_id=space_id,
        role="assistant",
        text=result_note,
        dot_id=space.get("dot_id"),
        sources=sources[-1:] if sources else [],
    )
    return {"space": db.get_dot_space(space_id, user["id"]), "reply": reply}
