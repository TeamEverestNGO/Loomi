"""vLLM OpenAI client, Ollama & cloud LLM model calls, vision batching, and prompt formatting."""
import base64
import json
import mimetypes
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import HTTPException
from openai import OpenAI
import requests

import db
from backend.config import OLLAMA_PROMPT_MODEL, OLLAMA_URL
from backend.services.image_prep import optimize_image_for_ocr
from backend.services.mcp_client import build_llm_tools, call_mcp_tool
from backend.services.progress import emit_progress, update_last_progress
from backend.services.web_search import search_images, search_web

_clients: dict[str, OpenAI] = {}
_vision_cache: dict[str, bool] = {}


def client_for(m: dict) -> OpenAI:
    """Return a cached OpenAI client configured for the given model endpoint."""
    if m["id"] not in _clients or _clients[m["id"]].base_url != m["url"]:
        _clients[m["id"]] = OpenAI(base_url=m["url"], api_key="none", timeout=180)
    return _clients[m["id"]]


def is_online(m: dict) -> bool:
    """Check whether a model's vLLM endpoint is reachable."""
    try:
        client_for(m).with_options(timeout=2, max_retries=0).models.list()
        return True
    except Exception:
        return False


def run_direct(m: dict, src: Path, prompt: str) -> tuple[str, int, int]:
    """Run vision-language OCR and return (text, prompt_tokens, completion_tokens)."""
    opt_src = optimize_image_for_ocr(src, max_side=1800)
    try:
        mime = mimetypes.guess_type(opt_src.name)[0] or "image/jpeg"
        b64 = base64.b64encode(opt_src.read_bytes()).decode()

        kwargs = {
            "model": m["model"],
            "temperature": 0,
            "frequency_penalty": 0.05,
            "extra_body": {"repetition_penalty": 1.08},
            "messages": [{
                "role": "user",
                "content": [
                    {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}},
                    {"type": "text", "text": prompt},
                ],
            }],
        }
        if m.get("max_tokens"):
            kwargs["max_tokens"] = int(m["max_tokens"])

        t0 = time.time()
        r = client_for(m).chat.completions.create(**kwargs)

        elapsed = time.time() - t0
        finish = r.choices[0].finish_reason
        text = r.choices[0].message.content or ""
        u = r.usage
        if u:
            prompt_tokens = int(u.prompt_tokens)
            completion_tokens = int(u.completion_tokens)
            speed = completion_tokens / elapsed if elapsed > 0 else 0
            print(
                f"[ocr:{m['id']}] finish={finish} prompt={prompt_tokens} "
                f"completion={completion_tokens} took={elapsed:.1f}s speed={speed:.1f} tok/s",
                flush=True,
            )
        else:
            prompt_tokens = 1200
            completion_tokens = max(1, len(text) // 4)
            print(f"[ocr:{m['id']}] finish={finish} took={elapsed:.1f}s", flush=True)
        if finish == "length":
            print(f"[ocr:{m['id']}] WARNING: hit context limit, output may be cut off", flush=True)

        return text, prompt_tokens, completion_tokens
    finally:
        if opt_src != src and opt_src.exists():
            opt_src.unlink(missing_ok=True)


HIDDEN_OLLAMA_MODELS = {"muse-glimmer:latest", "muse-glimmer:30b"}


def list_text_models(user: Optional[dict] = None) -> list[dict]:
    """List local Ollama models and enabled cloud models, annotated with per-user cloud limits."""
    local_models: list[dict] = []
    seen_ids: set[str] = set()
    try:
        res = requests.get(f"{OLLAMA_URL}/api/tags", timeout=2)
        if res.status_code == 200:
            for m in res.json().get("models", []):
                mid = m.get("name")
                if not mid or mid in HIDDEN_OLLAMA_MODELS:
                    continue
                is_cloud = mid.endswith("-cloud") or mid.endswith(":cloud")
                seen_ids.add(mid)
                local_models.append({
                    "id": mid,
                    "label": mid,
                    "size": m.get("size", 0),
                    "is_cloud": is_cloud,
                    "provider": "ollama-cloud" if is_cloud else "ollama-local",
                    "allowed": True,
                })
    except Exception:
        pass

    if not local_models:
        local_models.append({
            "id": OLLAMA_PROMPT_MODEL,
            "label": OLLAMA_PROMPT_MODEL,
            "size": 0,
            "is_cloud": False,
            "provider": "ollama-local",
            "allowed": True,
        })
        seen_ids.add(OLLAMA_PROMPT_MODEL)

    for cm in db.list_cloud_models(enabled_only=True):
        if cm["id"] in seen_ids:
            continue
        local_models.append({
            "id": cm["id"],
            "label": cm["label"],
            "size": 0,
            "is_cloud": True,
            "provider": cm.get("provider") or "ollama-cloud",
            "allowed": True,
        })

    if user:
        req_limit = int(user.get("cloud_request_limit") or 0)
        tok_limit = int(user.get("cloud_token_limit") or 0)
        req_used = int(user.get("cloud_requests_used") or 0)
        tok_used = int(user.get("cloud_tokens_used") or 0)
        rem_reqs = max(0, req_limit - req_used) if req_limit > 0 else None
        rem_toks = max(0, tok_limit - tok_used) if tok_limit > 0 else None
        for item in local_models:
            if item["is_cloud"]:
                ok, reason = db.check_user_cloud_access(user["id"], item["id"])
                item["allowed"] = ok
                item["reason"] = reason
                item["remaining_requests"] = rem_reqs
                item["remaining_tokens"] = rem_toks
                item["cloud_request_limit"] = req_limit
                item["cloud_requests_used"] = req_used
    return local_models


def resolve_prompt_target(text_model: Optional[str], web_search: bool, user: Optional[dict]) -> dict:
    """Resolve skill/cloud configuration and enforce per-user cloud access checks."""
    chosen = (text_model or "").strip() or OLLAMA_PROMPT_MODEL
    display_name = chosen
    skill_prompt = ""
    knowledge = ""
    mcp_connector_ids: list[int] = []

    if chosen.startswith("dot:"):
        try:
            dot_id = int(chosen.split(":", 1)[1])
            dot = db.get_dot(dot_id, user["id"] if user else None)
            if dot:
                display_name = dot["name"]
                chosen = dot["base_model"] or OLLAMA_PROMPT_MODEL
                prompt_parts = []
                if dot.get("role_title"):
                    prompt_parts.append(f"Role: {dot['role_title']}")
                if dot.get("system_prompt"):
                    prompt_parts.append(dot["system_prompt"].strip())
                if dot.get("memory_notes"):
                    prompt_parts.append(f"Persistent Dot memory:\n{dot['memory_notes'].strip()}")
                if dot.get("skill_id"):
                    linked = db.get_skilled_model(int(dot["skill_id"]))
                    if linked:
                        if linked.get("system_prompt"):
                            prompt_parts.append(linked["system_prompt"].strip())
                        knowledge = (linked.get("knowledge_base") or "").strip()
                skill_prompt = "\n\n".join(p for p in prompt_parts if p)
                mcp_connector_ids = list(dot.get("mcp_connector_ids") or [])
                if not web_search and dot.get("web_search_default"):
                    web_search = True
        except Exception:
            chosen = OLLAMA_PROMPT_MODEL
    elif chosen.startswith("skill:"):
        try:
            skill_id = int(chosen.split(":", 1)[1])
            skill = db.get_skilled_model(skill_id)
            if skill:
                display_name = skill["name"]
                chosen = skill["base_model"] or OLLAMA_PROMPT_MODEL
                skill_prompt = (skill.get("system_prompt") or "").strip()
                knowledge = (skill.get("knowledge_base") or "").strip()
                mcp_connector_ids = list(skill.get("mcp_connector_ids") or [])
                if not web_search and skill.get("web_search_default"):
                    web_search = True
        except Exception:
            chosen = OLLAMA_PROMPT_MODEL

    cloud_cfg = db.get_cloud_model(chosen)
    is_cloud = bool(cloud_cfg) or chosen.endswith("-cloud") or chosen.endswith(":cloud")
    if is_cloud and user:
        ok, reason = db.check_user_cloud_access(user["id"], chosen)
        if not ok:
            raise HTTPException(status_code=403, detail=reason)

    return {
        "chosen": chosen,
        "display_name": display_name,
        "skill_prompt": skill_prompt,
        "knowledge": knowledge,
        "web_search": web_search,
        "mcp_connector_ids": mcp_connector_ids,
        "cloud_cfg": cloud_cfg,
        "is_cloud": is_cloud,
    }


def supports_ollama_vision(model_name: str, is_cloud: bool) -> bool:
    """Return True when a local Ollama model advertises vision capability."""
    if is_cloud or not model_name:
        return False
    if model_name in _vision_cache:
        return _vision_cache[model_name]
    try:
        r = requests.post(f"{OLLAMA_URL}/api/show", json={"model": model_name}, timeout=3)
        if r.status_code == 200:
            ok = "vision" in (r.json().get("capabilities") or [])
            _vision_cache[model_name] = ok
            return ok
    except Exception:
        pass
    return False


def build_system_prompt(skill_prompt: str, knowledge: str, has_doc: bool, has_web: bool, has_mcp: bool = False, can_search_web: bool = False) -> str:
    """Assemble system instructions from skill rules, knowledge base, and formatting rules."""
    parts = []
    if skill_prompt:
        parts.append(skill_prompt)
    else:
        parts.append(
            "You are a helpful, precise AI assistant. "
            + (
                "When document content or images are provided, read carefully and preserve exact item names, dates, IDs, and numbers. "
                if has_doc
                else ""
            )
            + "Format structured data cleanly as Markdown (use a Markdown table when listing items and prices)."
        )
    if knowledge:
        parts.append(f"Knowledge Base:\n{knowledge}")
    if has_web:
        parts.append("Use the provided web search results to answer up-to-date questions and cite sources like [1], [2].")
    elif can_search_web:
        parts.append(
            "You have a web_search tool. Call web_search autonomously only when answering needs current/up-to-date facts, "
            "external people/organizations, live info, or verification not in the attached files. Answer greetings, simple reasoning, "
            "and questions covered by attached files directly without searching. Cite web_search results like [1], [2]."
        )
    if has_mcp:
        parts.append(
            "You have connected MCP tools (e.g. Zoho, Notion, Airtable, Canva, custom servers). Call them when helpful to read, "
            "search, or write external records, and report the exact tool results concisely. "
            "IMPORTANT: Keep invoking tool calls directly until the entire task is finished. Never stop to write a narration "
            "like 'Now let me...' or 'Next I will...' without attaching the actual tool call—only reply with plain text once all tool work is done."
        )
    parts.append(
        f"Current date: {datetime.now().strftime('%B %d, %Y')}. "
        "When web search or MCP tool results provide information up to this date, treat them as current reality—"
        "never say 'As of my knowledge cutoff' or claim something is unreleased if the search results show it is already out."
    )
    return "\n\n".join(parts)


def merge_markdown_chunks(chunks: list[tuple[str, str]]) -> str:
    """Merge per-image Markdown tables, tagging 'No of Bill' with '<image_name> (#k)' per image."""
    if not chunks:
        return ""

    parsed_tables: list[tuple[str, list[str], str, list[list[str]]]] = []
    notes: list[str] = []
    for fname, chunk in chunks:
        lines = [ln.strip() for ln in chunk.splitlines() if ln.strip().startswith("|") and ln.strip().endswith("|")]
        if len(lines) >= 3 and set(lines[1].replace("|", "").replace("-", "").replace(":", "").strip()) == set():
            hdr = [c.strip() for c in lines[0].strip("|").split("|")]
            rows = [[c.strip() for c in r.strip("|").split("|")] for r in lines[2:]]
            parsed_tables.append((fname, hdr, lines[1], rows))
        elif chunk.strip():
            notes.append(f"## {fname}\n\n{chunk.strip()}" if len(chunks) > 1 else chunk.strip())

    if not parsed_tables:
        return "\n\n---\n\n".join(notes)

    first_norm = [c.lower() for c in parsed_tables[0][1]]
    if not all([c.lower() for c in hdr] == first_norm for _, hdr, _, _ in parsed_tables):
        return "\n\n---\n\n".join(f"## {fn}\n\n{txt}" for fn, txt in chunks if txt.strip())

    bill_no_idx = next((i for i, h in enumerate(first_norm) if h in ("no of bill", "no. of bill", "bill no")), None)
    serial_idx = next((i for i, h in enumerate(first_norm) if h in ("s.no", "sl.no")), None)
    ncols = len(parsed_tables[0][1])

    out_lines = ["| " + " | ".join(parsed_tables[0][1]) + " |", parsed_tables[0][2]]
    global_idx = 0
    for fname, _, _, rows in parsed_tables:
        for local_idx, cells in enumerate(rows, start=1):
            global_idx += 1
            padded = (cells + ["—"] * ncols)[:ncols]
            if bill_no_idx is not None:
                padded[bill_no_idx] = f"{fname} (#{local_idx})"
            elif serial_idx is not None:
                padded[serial_idx] = str(global_idx)
            out_lines.append("| " + " | ".join(padded) + " |")

    result = "\n".join(out_lines)
    if notes:
        result += "\n\n---\n\n" + "\n\n".join(notes)
    return result


def call_ollama_vision_batch(
    paths: list[Path],
    sys_prompt: str,
    prompt_text: str,
    chosen: str,
    think: bool = False,
) -> Optional[tuple[str, int, int]]:
    """Send a batch of images to an Ollama vision model."""
    b64_images: list[str] = []
    opt_paths: list[Path] = []
    try:
        for p in paths:
            try:
                opt = optimize_image_for_ocr(p, max_side=2000)
                if opt != p:
                    opt_paths.append(opt)
                b64_images.append(base64.b64encode(opt.read_bytes()).decode())
            except Exception as err:
                print(f"[ocr:vision] Skipping unreadable image {p.name}: {err}", flush=True)
        if not b64_images:
            return None

        t0 = time.time()
        opts = {"temperature": 0, "num_ctx": 16384}
        if think:
            opts["num_predict"] = 4096
        res = requests.post(
            f"{OLLAMA_URL}/api/chat",
            json={
                "model": chosen,
                "stream": False,
                "think": think,
                "keep_alive": "30m",
                "options": opts,
                "messages": [
                    {"role": "system", "content": sys_prompt},
                    {"role": "user", "content": prompt_text, "images": b64_images},
                ],
            },
            timeout=300,
        )
        if res.status_code == 200:
            data = res.json()
            text = (data.get("message") or {}).get("content", "").strip()
            in_tok = int(data.get("prompt_eval_count") or 0)
            out_tok = int(data.get("eval_count") or 0)
            elapsed = time.time() - t0
            if text:
                print(f"[ocr:vision:{chosen}] images={len(b64_images)} in={in_tok} out={out_tok} took={elapsed:.1f}s", flush=True)
                return text, in_tok, out_tok
    except Exception as err:
        print(f"[ocr:vision] Batch failed ({chosen}): {err}", flush=True)
    finally:
        for op in opt_paths:
            if op.exists():
                op.unlink(missing_ok=True)
    return None


def run_direct_vision(
    named_paths: list[tuple[str, Path]],
    user_prompt: str,
    text_model: Optional[str] = None,
    user: Optional[dict] = None,
    progress_id: Optional[str] = None,
) -> Optional[tuple[str, int, int, str]]:
    """Single-pass direct vision extraction per image with exact source filename tagging."""
    if not named_paths:
        return None

    cfg = resolve_prompt_target(text_model, False, user)
    chosen = cfg["chosen"]
    if not supports_ollama_vision(chosen, cfg["is_cloud"]):
        return None

    sys_prompt = build_system_prompt(cfg["skill_prompt"], cfg["knowledge"], has_doc=True, has_web=False)
    prompt_text = user_prompt.strip() or "Extract all visible items and fields from the image using the required format."
    emit_progress(progress_id, f"Applying {cfg['display_name']} rules.")

    from concurrent.futures import ThreadPoolExecutor

    total = len(named_paths)
    emit_progress(progress_id, f"Reading {total} image(s) with {cfg['display_name']}.")

    def _one_image(idx_pair: tuple[int, tuple[str, Path]]) -> tuple[int, str, Optional[str], int, int]:
        idx, (fname, p) = idx_pair
        t_img = time.time()
        res = call_ollama_vision_batch([p], sys_prompt, f"Source image: {fname}\n{prompt_text}", chosen, think=False)
        if not res:
            return idx, fname, None, 0, 0
        txt, i_tok, o_tok = res
        dt_img = time.time() - t_img
        row_cnt = max(0, len([ln for ln in txt.splitlines() if ln.strip().startswith("|")]) - 2)
        if row_cnt > 0:
            emit_progress(progress_id, f"Extracted {row_cnt} table row(s) from {fname} ({dt_img:.1f}s).")
        else:
            emit_progress(progress_id, f"Finished reading {fname} ({dt_img:.1f}s).")
        return idx, fname, txt, i_tok, o_tok

    if total == 1:
        results = [_one_image((0, named_paths[0]))]
    else:
        with ThreadPoolExecutor(max_workers=min(3, total)) as pool:
            results = sorted(pool.map(_one_image, enumerate(named_paths)), key=lambda x: x[0])

    outputs: list[tuple[str, str]] = []
    total_in = 0
    total_out = 0
    for _, fname, txt, i_tok, o_tok in results:
        if txt is None:
            if total == 1:
                return None
            emit_progress(progress_id, f"Skipped unreadable image: {fname}.")
            continue
        outputs.append((fname, txt))
        total_in += i_tok
        total_out += o_tok

    if not outputs:
        return None
    if len(outputs) > 1:
        emit_progress(progress_id, f"Merging and numbering results across {len(outputs)} images.")
    return merge_markdown_chunks(outputs), total_in, total_out, cfg["display_name"]


_MAX_TOOL_ROUNDS = 12


def resolve_effective_mcp_ids(
    cfg: dict,
    user: Optional[dict],
    explicit_mcp_ids: Optional[list[int]] = None,
) -> list[int]:
    """Merge explicit chat MCP IDs, skill-linked IDs, and provider-matched user connectors (e.g. Canva)."""
    merged: list[int] = []
    for mid in list(cfg.get("mcp_connector_ids") or []) + list(explicit_mcp_ids or []):
        if str(mid).isdigit() and int(mid) not in merged:
            merged.append(int(mid))
    is_te_cert = (
        cfg.get("display_name") == "Team Everest Certificate Maker"
        or "canva" in (cfg.get("skill_prompt") or "").lower()
    )
    if user and is_te_cert:
        for c in db.list_mcp_connectors(user["id"], include_secrets=False):
            if c.get("enabled") and c.get("provider") in ("canva", "airtable") and c["id"] not in merged:
                merged.append(int(c["id"]))
    return merged


def _parse_tool_args(raw_args: object) -> dict:
    if isinstance(raw_args, dict):
        return raw_args
    if isinstance(raw_args, str) and raw_args.strip():
        try:
            parsed = json.loads(raw_args)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}
    return {}


def _describe_mcp_action(
    conn_name: str,
    provider: str,
    real_tool: str,
    args: dict,
    session_design_ids: set[str],
    is_cert: bool = False,
) -> dict:
    """Build a human-readable trace row describing a live MCP tool invocation."""
    t = real_tool.lower().strip()
    q = str(args.get("query") or args.get("q") or "").strip()
    did = str(args.get("design_id") or args.get("id") or "").strip()
    title = str(args.get("title") or "").strip()

    if provider == "canva" or t in _CANVA_CERT_TOOLS or "design" in t:
        if t == "search-designs":
            return {
                "primary": "Searching existing certificates" if is_cert else "Searching Canva designs",
                "secondary": (q[:48] if q else conn_name),
                "kind": "search",
            }
        if t == "search-folders":
            return {"primary": "Checking Canva folders", "secondary": (q[:48] if q else conn_name), "kind": "search"}
        if t == "move-item-to-folder":
            return {"primary": "Moving certificate to folder", "secondary": str(args.get("to_folder_id") or "")[:48] or conn_name, "kind": "edit"}
        if t == "read-design":
            own = bool(did and did in session_design_ids)
            return {
                "primary": "Reading your certificate" if own else ("Reading other certificate" if is_cert else "Reading Canva design"),
                "secondary": did[:32] or conn_name,
                "kind": "read",
            }
        if t == "get-design-pages":
            own = bool(did and did in session_design_ids)
            return {
                "primary": "Inspecting your certificate pages" if own else ("Inspecting certificate template" if is_cert else "Reading design pages"),
                "secondary": did[:32] or conn_name,
                "kind": "read",
            }
        if t == "get-design-thumbnails":
            return {"primary": "Previewing certificate layout" if is_cert else "Fetching design thumbnails", "secondary": did[:32] or conn_name, "kind": "read"}
        if t == "copy-design":
            return {"primary": "Copying certificate template" if is_cert else "Copying Canva design", "secondary": (title or did)[:42] or conn_name, "kind": "edit"}
        if t == "create-design":
            return {"primary": "Creating your certificate" if is_cert else "Creating Canva design", "secondary": (title or str(args.get("format") or ""))[:42] or conn_name, "kind": "edit"}
        if t == "get-create-design-async-job":
            return {"primary": "Generating your certificate" if is_cert else "Checking design generation", "secondary": conn_name, "kind": "run"}
        if t == "edit-design":
            ops = args.get("operations")
            detail = f"{len(ops)} edit(s)" if isinstance(ops, list) and ops else (did[:28] or conn_name)
            return {"primary": "Editing your certificate" if is_cert else "Editing Canva design", "secondary": detail, "kind": "edit"}
        if t == "resize-design":
            return {"primary": "Resizing your certificate" if is_cert else "Resizing Canva design", "secondary": did[:32] or conn_name, "kind": "edit"}
        if t == "merge-designs":
            return {"primary": "Merging certificate pages" if is_cert else "Merging Canva designs", "secondary": conn_name, "kind": "edit"}
        if t == "get-export-formats":
            return {"primary": "Checking export formats", "secondary": conn_name, "kind": "read"}
        if t == "export-design":
            fmt = args.get("format")
            fmt_label = str(fmt.get("type") if isinstance(fmt, dict) else fmt or "").upper()
            return {"primary": "Exporting your certificate" if is_cert else "Exporting Canva design", "secondary": fmt_label or conn_name, "kind": "run"}
        if t in ("create-upload-url", "generate-image", "get-generate-image-job"):
            return {"primary": "Preparing certificate artwork" if is_cert else "Generating Canva asset", "secondary": conn_name, "kind": "run"}
        if t == "get-logged-in-account-details":
            return {"primary": "Checking connected Canva account", "secondary": conn_name, "kind": "read"}

    pretty = real_tool.replace("-", " ").replace("_", " ").strip()
    if any(k in t for k in ("search", "find", "list", "query")):
        kind = "search"
    elif any(k in t for k in ("read", "get", "fetch", "view", "describe")):
        kind = "read"
    elif any(k in t for k in ("edit", "create", "update", "copy", "write", "patch", "delete", "add")):
        kind = "edit"
    else:
        kind = "run"
    return {"primary": f"Running {pretty}", "secondary": (q[:42] if q else conn_name), "kind": kind}


def _parse_first_json(text: str) -> Optional[dict]:
    """Decode the first JSON object from single- or multi-block MCP tool text output."""
    s = (text or "").lstrip()
    if not s or s[0] != "{":
        return None
    try:
        obj, _ = json.JSONDecoder().raw_decode(s)
        return obj if isinstance(obj, dict) else None
    except Exception:
        return None


def _enrich_mcp_step(
    step: dict,
    real_tool: str,
    result_str: str,
    session_design_ids: set[str],
) -> dict:
    """Attach discovered Canva design IDs/titles to the current trace step when JSON metadata is present."""
    parsed = _parse_first_json(result_str)
    if not parsed:
        return step

    design = parsed.get("design") if isinstance(parsed.get("design"), dict) else parsed
    did = str(design.get("id") or design.get("design_id") or "").strip()
    title = str(design.get("title") or "").strip()
    if did and real_tool in ("copy-design", "create-design", "edit-design"):
        session_design_ids.add(did)

    updated = dict(step)
    if title:
        updated["secondary"] = title[:48] + ("…" if len(title) > 48 else "")
    elif real_tool == "search-designs" and isinstance(parsed.get("items"), list):
        n = len(parsed["items"])
        first_title = str((parsed["items"][0] or {}).get("title") or "").strip() if n else ""
        if first_title:
            updated["secondary"] = f"{n} match{'es' if n != 1 else ''} · {first_title[:32]}"
        else:
            updated["secondary"] = f"{n} design{'s' if n != 1 else ''} found"
    return updated


_WEB_SEARCH_TOOL = {
    "type": "function",
    "function": {
        "name": "web_search",
        "description": (
            "Search the live web when answering requires current or recent facts, live data, external people, "
            "organizations, documentation, or verification not present in attached files."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Concise search query keywords."},
            },
            "required": ["query"],
        },
    },
}

_IMAGE_SEARCH_TOOL = {
    "type": "function",
    "function": {
        "name": "web_image_search",
        "description": (
            "Search the web (Openverse, openly licensed) for decorative images, graphics, borders, backgrounds or icons. "
            "Returns direct HTTPS image URLs. To use one in Canva: call upload-asset-from-url with the chosen url to get a media_id, "
            "then edit-design insert_fill with that media_id."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "What to find, e.g. 'green leaf border frame transparent'."},
                "png_only": {"type": "boolean", "description": "Only PNG files (best for transparent graphics). Default true."},
                "max_results": {"type": "integer", "description": "1-10, default 6."},
            },
            "required": ["query"],
        },
    },
}

_DESIGN_ID_KEYS = ("design", "design_metadata")


def _source_memory_fields(real_tool: str, args: dict, result_str: str) -> dict:
    """Compact facts saved with each MCP source so later turns can reuse design/transaction/preview URLs."""
    out: dict = {}
    parsed = _parse_first_json(result_str) or {}
    refs = []
    preview_url = ""
    design_url = ""
    for key in _DESIGN_ID_KEYS:
        d = parsed.get(key)
        if isinstance(d, dict) and d.get("id"):
            refs.append({"id": str(d["id"]), "title": str(d.get("title") or "")[:80]})
            urls = d.get("urls") or {}
            design_url = design_url or str(urls.get("edit_url") or urls.get("view_url") or d.get("edit_url") or "")
            thumb = (d.get("thumbnail") or {}).get("url") if isinstance(d.get("thumbnail"), dict) else ""
            preview_url = preview_url or str(thumb or "")
    if isinstance(parsed.get("thumbnail_urls"), list) and parsed["thumbnail_urls"]:
        preview_url = preview_url or str(parsed["thumbnail_urls"][0] or "")
    if isinstance(parsed.get("thumbnails"), list):
        for t in parsed["thumbnails"]:
            if isinstance(t, dict) and t.get("url"):
                preview_url = preview_url or str(t["url"])
                break
    if refs:
        out["design_refs"] = refs
    if preview_url.startswith("https://"):
        out["preview_url"] = preview_url
    if design_url.startswith("https://"):
        out["design_url"] = design_url
    txn = (parsed.get("transaction") or {}).get("transaction_id") if isinstance(parsed.get("transaction"), dict) else None
    txn = txn or args.get("transaction_id")
    if txn:
        out["txn"] = str(txn)
    if args.get("finalize"):
        out["finalize"] = str(args["finalize"])
    if real_tool == "upload-asset-from-url":
        asset = parsed.get("asset") or (parsed.get("job") or {}).get("asset") or {}
        mid = asset.get("id") if isinstance(asset, dict) else None
        if mid:
            out["media_id"] = str(mid)
    return out


def _run_web_search_tool(args: dict, sources: list[dict], progress_id: Optional[str]) -> str:
    q = str(args.get("query") or "").strip()
    if not q:
        return "Error: search query is required."
    step = {"primary": "Searching the web", "secondary": q[:48], "kind": "search"}
    emit_progress(progress_id, step)
    results = search_web(q, max_results=5)
    update_last_progress(progress_id, {**step, "secondary": f"{len(results)} found · {q[:32]}" if results else q[:48]})
    if not results:
        return "No live web results found (or search temporarily unavailable). Answer only from verified context without fabricating facts."
    offset = len(sources)
    lines: list[str] = []
    for i, r in enumerate(results, start=1):
        sources.append({**r, "kind": "search"})
        lines.append(f"[{offset + i}] {r['title']}\nURL: {r['url']}\n{r['snippet']}")
    return "\n\n".join(lines)


def _run_image_search_tool(args: dict, sources: list[dict], progress_id: Optional[str]) -> str:
    q = str(args.get("query") or "").strip()
    png_only = args.get("png_only", True) is not False
    try:
        limit = int(args.get("max_results") or 6)
    except Exception:
        limit = 6
    step = {"primary": "Searching free graphics", "secondary": q[:48], "kind": "search"}
    emit_progress(progress_id, step)
    results = search_images(q, limit, png_only=png_only)
    if not results and png_only:
        results = search_images(q, limit, png_only=False)
    step = dict(step, secondary=f"{len(results)} found · {q[:32]}")
    update_last_progress(progress_id, step)
    sources.append(
        {
            "title": "Web · Openverse: Searching free graphics",
            "tool": "web_image_search",
            "action": step["primary"],
            "detail": step["secondary"],
            "kind": "search",
            "url": (results[0]["landing_url"] if results else "") or "https://openverse.org",
            "snippet": "; ".join(r["title"] for r in results[:3])[:220],
        }
    )
    return json.dumps(
        {
            "results": [
                {k: r[k] for k in ("title", "url", "license", "source", "width", "height")} for r in results
            ],
            "note": "Prefer cc0/public-domain/transparent PNGs. Pass a chosen url to upload-asset-from-url, then use the returned media_id. Credit the source and license in your reply.",
        }
    )


def _await_canva_async_job(
    conn: dict,
    real_tool: str,
    args: dict,
    result_str: str,
    step: dict,
    progress_id: Optional[str],
    tracked_ids: set[str],
) -> tuple[str, dict]:
    """Wait per Canva's polling_policy.wait_seconds and resolve async design/image jobs server-side."""
    if real_tool not in (
        "create-design",
        "get-create-design-async-job",
        "generate-image",
        "get-generate-image-job",
    ):
        return result_str, step

    cur = result_str
    poll_tool = (
        "get-generate-image-job"
        if real_tool in ("generate-image", "get-generate-image-job")
        else "get-create-design-async-job"
    )
    intent = str(args.get("user_intent") or "Wait for Canva generation job to complete")[:250]

    for attempt in range(1, 9):
        data = _parse_first_json(cur)
        if not data:
            break

        job = data.get("job") if isinstance(data.get("job"), dict) else data
        status = str(job.get("status") or data.get("status") or "").lower()
        code = str(job.get("code") or data.get("code") or "").lower()
        has_result = bool(job.get("design") or data.get("design") or job.get("result") or data.get("result"))
        if has_result or status in ("success", "completed", "done", "failed", "error"):
            did = str(((job.get("design") or data.get("design") or {}).get("id")) or "").strip()
            if did:
                tracked_ids.add(did)
            return cur, _enrich_mcp_step(step, real_tool, cur, tracked_ids)

        policy = job.get("polling_policy") or data.get("polling_policy") or {}
        job_id = str(job.get("job_id") or data.get("job_id") or job.get("jobId") or data.get("jobId") or args.get("job_id") or args.get("jobId") or "").strip()
        cont = str(job.get("continuation_token") or data.get("continuation_token") or args.get("continuation_token") or "").strip()

        pending = (
            status in ("in_progress", "pending", "running")
            or code == "polled_too_early"
            or "polled_too_early" in cur.lower()
            or (bool(policy) and bool(job_id))
        )
        if not pending or not job_id:
            break
        if poll_tool == "get-create-design-async-job" and not cont:
            break

        try:
            wait_raw = float(policy.get("wait_seconds") or 5)
        except Exception:
            wait_raw = 5.0
        sleep_sec = max(2.5, min(wait_raw + 0.5, 15.0))

        waiting_step = dict(step)
        waiting_step["secondary"] = f"Waiting {int(round(sleep_sec))}s for Canva ({attempt}/8)"
        update_last_progress(progress_id, waiting_step)
        time.sleep(sleep_sec)

        poll_args = (
            {"jobId": job_id}
            if poll_tool == "get-generate-image-job"
            else {"job_id": job_id, "continuation_token": cont, "user_intent": intent}
        )
        try:
            cur = call_mcp_tool(conn, poll_tool, poll_args)
        except Exception as exc:
            return f"MCP tool '{poll_tool}' failed while polling: {exc}", step

    return cur, _enrich_mcp_step(step, real_tool, cur, tracked_ids)


_READ_ONLY_PREFIXES = ("search", "read", "get", "list", "fetch", "view", "describe", "check", "resolve", "help")


def _is_read_only_tool(real_tool: str) -> bool:
    low = (real_tool or "").lower().strip()
    return any(low.startswith(p) for p in _READ_ONLY_PREFIXES)


def _cert_registry_hint() -> str:
    try:
        from backend.services.certificate_service import registry_prompt_hint

        return registry_prompt_hint()
    except Exception:
        return ""


def _execute_tool_calls(
    tool_calls: list[dict],
    dispatch: dict[str, tuple[dict, str]],
    sources: list[dict],
    is_openai: bool,
    progress_id: Optional[str] = None,
    session_design_ids: Optional[set[str]] = None,
    seen_calls: Optional[dict[str, str]] = None,
    is_cert: bool = False,
) -> list[dict]:
    """Execute MCP tool calls from either OpenAI or Ollama responses and return tool messages."""
    tool_msgs: list[dict] = []
    tracked_ids = session_design_ids if session_design_ids is not None else set()
    cache = seen_calls if seen_calls is not None else {}
    for tc in tool_calls:
        fn = tc.get("function") or {}
        fn_name = str(fn.get("name") or "")
        args = _parse_tool_args(fn.get("arguments"))
        entry = dispatch.get(fn_name)
        if fn_name == "web_image_search":
            result_str = _run_image_search_tool(args, sources, progress_id)
        elif fn_name == "web_search":
            call_key = f"web_search:{json.dumps(args, sort_keys=True)}"
            if call_key in cache:
                result_str = cache[call_key]
            else:
                result_str = _run_web_search_tool(args, sources, progress_id)
                cache[call_key] = result_str
        elif not entry:
            result_str = f"Error: unknown tool '{fn_name}'."
        else:
            conn, real_tool = entry
            call_key = f"{fn_name}:{json.dumps(args, sort_keys=True)}"
            read_only = _is_read_only_tool(real_tool)
            if read_only and call_key in cache:
                result_str = (
                    f"Already called '{real_tool}' with these exact arguments earlier in this turn. "
                    f"Reuse the earlier result instead of repeating the call:\n{cache[call_key][:900]}"
                )
            else:
                conn_name = conn.get("name", "Connector")
                provider = (conn.get("provider") or "").lower()
                step = _describe_mcp_action(conn_name, provider, real_tool, args, tracked_ids, is_cert=is_cert)
                emit_progress(progress_id, step)
                try:
                    result_str = call_mcp_tool(conn, real_tool, args)
                except Exception as exc:
                    result_str = f"MCP tool '{real_tool}' failed: {exc}"
                else:
                    # (Removed: the broad search-designs({}) fallback. It returned every design in the account,
                    # including blank 1920x1080 copies, and the model copied those instead of real templates.)
                    result_str, step = _await_canva_async_job(
                        conn, real_tool, args, result_str, step, progress_id, tracked_ids
                    )
                    step = _enrich_mcp_step(step, real_tool, result_str, tracked_ids)
                    update_last_progress(progress_id, step)
                if read_only:
                    cache[call_key] = result_str
                else:
                    # A write changes the design: earlier reads (read-design, thumbnails) are now stale.
                    for k in [k for k in cache if not k.startswith("web_search:")]:
                        cache.pop(k, None)
                low = result_str.lower()
                if "permission_denied" in low or "not allowed to access design" in low:
                    result_str = (
                        f"{result_str}\n\n[Note: this Canva account cannot open that design. Do NOT retry it and do NOT "
                        f"call create-design or resize-design. {_cert_registry_hint()}]"
                    )
                sources.append(
                    {
                        "title": f"MCP · {conn_name}: {step['primary']}",
                        "tool": real_tool,
                        "action": step["primary"],
                        "detail": step.get("secondary") or "",
                        "kind": step.get("kind") or "run",
                        "url": conn.get("url") or "",
                        "snippet": result_str[:220],
                        **_source_memory_fields(real_tool, args, result_str),
                    }
                )
        msg = {"role": "tool", "content": result_str}
        if is_openai and tc.get("id"):
            msg["tool_call_id"] = tc["id"]
        elif not is_openai:
            msg["tool_name"] = fn_name
        tool_msgs.append(msg)
    return tool_msgs


def _run_cloud_chat(
    cloud_cfg: dict,
    chosen: str,
    messages: list[dict],
    tools: list[dict],
    dispatch: dict[str, tuple[dict, str]],
    sources: list[dict],
    has_doc: bool,
    progress_id: Optional[str] = None,
    is_cert: bool = False,
) -> tuple[str, int, int]:
    oai = OpenAI(
        base_url=cloud_cfg["endpoint_url"].strip(),
        api_key=(cloud_cfg.get("api_key") or "none").strip() or "none",
        timeout=90,
    )
    in_tok = 0
    out_tok = 0
    active_tools = tools
    session_design_ids: set[str] = set()
    seen_calls: dict[str, str] = {}
    did_run_tools = False
    for _ in range(_MAX_TOOL_ROUNDS):
        kwargs = {"model": chosen, "temperature": 0.2 if not has_doc else 0, "messages": messages}
        if active_tools:
            kwargs["tools"] = active_tools
        r = oai.chat.completions.create(**kwargs)
        in_tok += int(getattr(r.usage, "prompt_tokens", 0) or 0)
        out_tok += int(getattr(r.usage, "completion_tokens", 0) or 0)
        msg = r.choices[0].message
        raw_calls = getattr(msg, "tool_calls", None) or []
        if raw_calls and active_tools:
            did_run_tools = True
            serialized = [tc.model_dump() for tc in raw_calls]
            messages.append({"role": "assistant", "content": msg.content or "", "tool_calls": serialized})
            messages.extend(
                _execute_tool_calls(
                    serialized,
                    dispatch,
                    sources,
                    is_openai=True,
                    progress_id=progress_id,
                    session_design_ids=session_design_ids,
                    seen_calls=seen_calls,
                    is_cert=is_cert,
                )
            )
            emit_progress(progress_id, {"primary": "Reviewing results and writing response", "kind": "read"})
            continue
        return (msg.content or "").strip(), in_tok, out_tok
    if did_run_tools:
        messages.append({
            "role": "user",
            "content": "Stop calling tools now and reply to the user directly. Summarize what tools succeeded, any exact permission_denied or template errors returned, and what is needed next.",
        })
        r = oai.chat.completions.create(model=chosen, temperature=0.2 if not has_doc else 0, messages=messages)
        in_tok += int(getattr(r.usage, "prompt_tokens", 0) or 0)
        out_tok += int(getattr(r.usage, "completion_tokens", 0) or 0)
        return (r.choices[0].message.content or "").strip(), in_tok, out_tok
    return "", in_tok, out_tok


_CANVA_CERT_TOOLS = {
    "read-design",
    "copy-design",
    "edit-design",
    "search-designs",
    "get-export-formats",
    "export-design",
    "get-design-thumbnails",
    "get-design-pages",
    "resize-design",
    "merge-designs",
    "create-upload-url",
    "generate-image",
    "get-generate-image-job",
    "create-design",
    "get-create-design-async-job",
    "upload-asset-from-url",
    "search-folders",
    "list-folder-items",
    "move-item-to-folder",
    "get-logged-in-account-details",
}


def _run_ollama_chat(
    chosen: str,
    messages: list[dict],
    tools: list[dict],
    dispatch: dict[str, tuple[dict, str]],
    sources: list[dict],
    has_doc: bool,
    is_cloud: bool,
    progress_id: Optional[str] = None,
    is_cert: bool = False,
) -> tuple[str, int, int]:
    in_tok = 0
    out_tok = 0
    active_tools = tools
    session_design_ids: set[str] = set()
    seen_calls: dict[str, str] = {}
    did_run_tools = False
    narration_nudges = 0
    ctx_size = 131072 if (dispatch or sum(len(str(m.get("content") or "")) for m in messages) > 6000) else 16384
    req_timeout = 300 if tools else 120
    for round_idx in range(_MAX_TOOL_ROUNDS):
        payload = {
            "model": chosen,
            "stream": False,
            "think": False,
            "keep_alive": "30m",
            "options": {"temperature": 0.2 if not has_doc else 0, "num_ctx": ctx_size},
            "messages": messages,
        }
        if active_tools:
            payload["tools"] = active_tools
        res = requests.post(f"{OLLAMA_URL}/api/chat", json=payload, timeout=req_timeout)
        if res.status_code == 400 and active_tools and "tool" in res.text.lower():
            # Selected Ollama model does not support tool calling; retry cleanly without tools.
            active_tools = []
            continue
        if res.status_code != 200:
            err_txt = res.text[:240]
            print(f"[ocr:prompt-filter] Ollama HTTP {res.status_code} ({chosen}): {err_txt}", flush=True)
            if is_cloud or not has_doc:
                try:
                    detail = res.json().get("error") or err_txt
                except Exception:
                    detail = err_txt
                raise HTTPException(status_code=502, detail=f"Model '{chosen}': {detail}")
            break
        data = res.json()
        in_tok += int(data.get("prompt_eval_count") or 0)
        out_tok += int(data.get("eval_count") or 0)
        msg = data.get("message") or {}
        tool_calls = msg.get("tool_calls") or []
        if tool_calls and active_tools:
            did_run_tools = True
            messages.append({"role": "assistant", "content": msg.get("content") or "", "tool_calls": tool_calls})
            messages.extend(
                _execute_tool_calls(
                    tool_calls,
                    dispatch,
                    sources,
                    is_openai=False,
                    progress_id=progress_id,
                    session_design_ids=session_design_ids,
                    seen_calls=seen_calls,
                    is_cert=is_cert,
                )
            )
            emit_progress(progress_id, {"primary": "Reviewing results and writing response", "kind": "read"})
            continue
        text_out = (msg.get("content") or "").strip()
        if text_out:
            low_out = text_out.lower()
            looks_like_narration = (
                did_run_tools
                and active_tools
                and narration_nudges < 2
                and round_idx < _MAX_TOOL_ROUNDS - 1
                and len(text_out) < 320
                and any(
                    p in low_out
                    for p in ("now let me", "let me now", "next, let me", "next let me", "let me get ", "let me fetch ", "let me check ", "let me inspect ", "i will now ", "now i will ")
                )
            )
            if looks_like_narration:
                narration_nudges += 1
                messages.append({"role": "assistant", "content": text_out})
                messages.append({
                    "role": "user",
                    "content": "Do not narrate—actually invoke the next tool call now to continue and complete the task.",
                })
                continue
            return text_out, in_tok, out_tok
        break
    if did_run_tools:
        messages.append({
            "role": "user",
            "content": "Stop calling tools now and reply to the user directly. Summarize what succeeded, any exact permission_denied or template errors returned (including design IDs), and what the user needs to do next.",
        })
        final_res = requests.post(
            f"{OLLAMA_URL}/api/chat",
            json={
                "model": chosen,
                "stream": False,
                "think": False,
                "keep_alive": "30m",
                "options": {"temperature": 0.2 if not has_doc else 0, "num_ctx": ctx_size},
                "messages": messages,
            },
            timeout=req_timeout,
        )
        if final_res.status_code == 200:
            fdata = final_res.json()
            in_tok += int(fdata.get("prompt_eval_count") or 0)
            out_tok += int(fdata.get("eval_count") or 0)
            return ((fdata.get("message") or {}).get("content") or "").strip(), in_tok, out_tok
    return "", in_tok, out_tok


def apply_user_prompt(
    raw_text: str,
    user_prompt: str,
    text_model: Optional[str] = None,
    history: Optional[list[dict]] = None,
    web_search: bool = False,
    generate_image: bool = False,
    image_layout: Optional[str] = None,
    user: Optional[dict] = None,
    mcp_ids: Optional[list[int]] = None,
    progress_id: Optional[str] = None,
    tool_memory: str = "",
    chat_id: Optional[str | int] = None,
) -> tuple[str, int, int, str, list[dict]]:
    """Run text chat / prompt filtering via local Ollama or cloud models, with MCP tool calling & limits.

    Pass chat_id so certificate drafts are tracked per chat (otherwise per user).
    """
    cfg = resolve_prompt_target(text_model, web_search, user)
    chosen = cfg["chosen"]
    display_name = cfg["display_name"]
    cloud_cfg = cfg["cloud_cfg"]
    is_cloud = cfg["is_cloud"]
    web_search = cfg["web_search"]
    is_cert = (
        cfg.get("display_name") == "Team Everest Certificate Maker"
        or "certificate" in (cfg.get("skill_prompt") or "").lower()
        or "canva" in (cfg.get("skill_prompt") or "").lower()
    )

    merged_mcp_ids = resolve_effective_mcp_ids(cfg, user, mcp_ids)

    tools: list[dict] = []
    dispatch: dict[str, tuple[dict, str]] = {}
    connector_names: list[str] = []
    connectors: list[dict] = []
    if merged_mcp_ids:
        connectors = db.get_mcp_connectors_by_ids(
            merged_mcp_ids,
            user["id"] if user else None,
            is_admin=bool(user and user.get("role") == "admin"),
        ) or []

    from backend.services import certificate_service as certs

    job_key = f"chat:{chat_id}" if chat_id is not None else f"user:{user['id'] if user else 'anon'}"
    pending_cert = (
        chat_id is not None
        and certs.is_enabled()
        and ((certs.STORE.get(job_key) or {}).get("status") in ("preview", "needs_info"))
    )
    if pending_cert and not connectors and user:
        canva_ids = [
            int(c["id"]) for c in db.list_mcp_connectors(user["id"], include_secrets=False)
            if c.get("enabled") and (c.get("provider") == "canva" or "canva" in (c.get("url") or "").lower())
        ]
        if canva_ids:
            connectors = db.get_mcp_connectors_by_ids(
                canva_ids[:1], user["id"], is_admin=bool(user.get("role") == "admin")
            ) or []

    # Airtable 10k-record batch donor sync skill: deterministic paginated API pipeline.
    from backend.services import airtable_batch_skill as airtable_sync

    if airtable_sync.is_airtable_skill(cfg):
        airtable_res = airtable_sync.handle_message(
            user_prompt, history, cfg, user, connectors, chat_id, progress_id=progress_id
        )
        if airtable_res is not None:
            reply_text, airtable_sources = airtable_res
            return reply_text, 0, 0, display_name, airtable_sources

    # Certificates: deterministic pipeline (1 small model call + a fixed Canva sequence) instead of the tool loop.
    if (is_cert or pending_cert) and connectors:
        canva = certs.find_canva_connector(connectors) if certs.is_enabled() else None
        if canva:
            message = user_prompt
            if (raw_text or "").strip():  # e.g. an attached list of names
                message += f"\n\nAttached file contents (use for names/dates):\n{raw_text[:6000]}"
            res = certs.handle_message(message, history, cfg, canva, job_key, progress_id)
            if res is not None:
                if is_cloud and user and not certs.SPEC_MODEL and (res.in_tok + res.out_tok) > 0:
                    db.increment_user_cloud_usage(user["id"], res.in_tok + res.out_tok)
                return res.text, res.in_tok, res.out_tok, display_name, res.sources

    if not is_cert and not pending_cert:
        from backend.services import chat_image_gen

        if generate_image or chat_image_gen.is_image_gen_request(user_prompt):
            img_reply, img_sources = chat_image_gen.handle_message(user_prompt, progress_id=progress_id, layout=image_layout)
            return img_reply, 0, 0, "Z-Image Turbo", img_sources

    if connectors:
        connector_names = [c.get("name") or "MCP" for c in connectors]
        pref = {"canva": _CANVA_CERT_TOOLS} if is_cert else None
        tools, dispatch = build_llm_tools(connectors, preferred_tools_by_provider=pref)

    if tools and (is_cert or web_search):
        tools = tools + [_IMAGE_SEARCH_TOOL]
    if not is_cert:
        tools = tools + [_WEB_SEARCH_TOOL]

    if cfg.get("is_skill"):
        emit_progress(
            progress_id,
            {
                "primary": f"Preparing {display_name}",
                "secondary": ", ".join(connector_names) if connector_names else "",
                "kind": "read",
            },
        )
    elif connectors:
        emit_progress(
            progress_id,
            {
                "primary": "Connecting MCP tools",
                "secondary": ", ".join(connector_names),
                "kind": "run",
            },
        )
    else:
        emit_progress(progress_id, {"primary": "Reading your request", "kind": "read"})

    sources: list[dict] = []
    web_context = ""
    if web_search:
        emit_progress(progress_id, {"primary": "Searching the web", "secondary": user_prompt[:48], "kind": "search"})
        sources = search_web(user_prompt, max_results=5)
        if sources:
            emit_progress(progress_id, {"primary": "Reading web sources", "secondary": f"{len(sources)} found", "kind": "read"})
            formatted = "\n\n".join(f"[{i + 1}] {s['title']}\nURL: {s['url']}\n{s['snippet']}" for i, s in enumerate(sources))
            web_context = f"\n\nWeb search results:\n{formatted}"

    has_doc = bool((raw_text or "").strip())
    has_attachments = "<attachment " in (raw_text or "")
    has_web_tool = any((t.get("function") or {}).get("name") == "web_search" for t in tools)
    sys_prompt = build_system_prompt(
        cfg["skill_prompt"],
        cfg["knowledge"],
        has_doc=has_doc,
        has_web=bool(web_context),
        has_mcp=bool(dispatch),
        can_search_web=has_web_tool,
    )
    if has_attachments:
        from backend.services.attachments import ATTACHMENT_RULE

        sys_prompt += f"\n\n{ATTACHMENT_RULE}"
    if is_cert and tools:
        sys_prompt += (
            "\nCanva certificate workflow (MUST follow): NEVER call create-design or resize-design (free-tier quota), never search "
            "for templates and never copy a design that is not in this list. "
            + _cert_registry_hint()
            + " Copy the template with copy-design, then "
            "read-design(design_id=<copied_id>, open_transaction=True) to get every element locator_id, then edit-design "
            "(finalize='keep_open' first for preview thumbnail, then 'commit' once approved) to update title, headline, award/greeting line, "
            "recipient name, body text, sign text ('You\\ndid it!' for Student, 'Thank\\n You' for Volunteer), Vision line "
            "('Vision: A world where everyone is a volunteer'), delete extra Volunteer-only closing lines for Student, and widen "
            "narrow text boxes (resize_element width 630-670, position_element left 60-80) so lines do not wrap awkwardly."
        )

    if is_cert and tools:
        sys_prompt += (
            "\nNew background, colors & new human portrait rule: Canva's MCP cannot browse Canva's built-in elements, and remove-background "
            "requires Canva Pro (do not call it). When the user asks for a NEW background, theme, border, colors, or a NEW human/person photo: "
            "(1) inspect the copied design's element locator_ids in read-design so you identify the background image/shape, border shapes, and human portrait element; "
            "(2) obtain new media via generate-image first (or fall back to web_image_search with short 2-3 word queries like 'green leaves texture' + upload-asset-from-url if generate-image hits quota/errors; "
            "use png_only=true + insert_fill + layer_element(position='back') for transparent decorative borders/leaves); "
            "(3) replace the existing background image or human portrait directly in-place with edit-design update_fill(locator_id=..., asset_type='image', asset_id=media_id, alt_text=...) "
            "(or insert_fill + layer_element(position='back') for a new background if none existed), and update borders/accent colors with recolor_element; "
            "ensure text color contrasts clearly with any new background. "
            "CRITICAL CANVA RULE: edits with finalize='keep_open' are draft-only and are NOT visible when opening canva.com/d/... links! "
            "When replying on keep_open, clearly tell the user the draft preview is attached in chat and edits are NOT saved on the Canva link until they reply 'yes' to commit. "
            "Once committed (finalize='commit'), share the saved Canva link."
        )
    if tool_memory:
        sys_prompt += (
            "\n\nEarlier activity in this chat (reuse these exact IDs; do not search or copy again unless asked):\n" + tool_memory
        )

    messages = [{"role": "system", "content": sys_prompt}]
    if has_doc:
        label = "Attached file contents" if has_attachments else "Document OCR text"
        messages.append({"role": "user", "content": f"{label}:\n{raw_text}"})
    for turn in (history or []):
        role = turn.get("role")
        content = (turn.get("text") or turn.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            messages.append({"role": role, "content": content})

    messages.append({"role": "user", "content": user_prompt + web_context if web_context else user_prompt})
    if not tools:
        emit_progress(progress_id, {"primary": "Thinking it through", "kind": "read"})

    try:
        if cloud_cfg and (cloud_cfg.get("endpoint_url") or "").strip():
            filtered, in_tok, out_tok = _run_cloud_chat(
                cloud_cfg, chosen, messages, tools, dispatch, sources, has_doc, progress_id=progress_id, is_cert=is_cert
            )
        else:
            filtered, in_tok, out_tok = _run_ollama_chat(
                chosen, messages, tools, dispatch, sources, has_doc, is_cloud, progress_id=progress_id, is_cert=is_cert
            )
        if filtered:
            if is_cloud and user:
                db.increment_user_cloud_usage(user["id"], in_tok + out_tok)
            return filtered, in_tok, out_tok, display_name, sources
    except HTTPException:
        raise
    except Exception as err:
        print(f"[ocr:prompt-filter] Model failed ({chosen}): {err}", flush=True)
        if not has_doc:
            raise HTTPException(status_code=502, detail=f"Model '{chosen}' timed out or failed: {err}")
    return raw_text or "Could not get a response from the text model.", 0, 0, display_name, sources
