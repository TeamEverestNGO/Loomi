"""Deterministic Loomi skill for Airtable schema analysis and 10,000-record batch donor syncing."""

from __future__ import annotations

import json
import os
import re
import sqlite3
import time
from typing import Any, Optional

import requests

from backend import db
from backend.services.progress import emit_progress

SKILL_NAME = "Airtable Donor Batch Sync"
DEFAULT_BATCH_SIZE = 10000
API_ROOT = "https://api.airtable.com/v0"
_URL_RE = re.compile(r"airtable\.com/(app[A-Za-z0-9]+)(?:/(tbl[A-Za-z0-9]+))?")


def is_airtable_skill(cfg: dict[str, Any]) -> bool:
    name = (cfg.get("display_name") or "").strip().lower()
    return name == SKILL_NAME.lower()


def _ensure_state_table() -> None:
    with db.get_conn() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS airtable_batch_state (
                state_key TEXT PRIMARY KEY,
                config_json TEXT NOT NULL DEFAULT '{}',
                total_processed INTEGER NOT NULL DEFAULT 0,
                total_created INTEGER NOT NULL DEFAULT 0,
                total_linked INTEGER NOT NULL DEFAULT 0,
                batch_number INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            )
            """
        )


def _load_state(state_key: str) -> dict[str, Any]:
    _ensure_state_table()
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT config_json, total_processed, total_created, total_linked, batch_number FROM airtable_batch_state WHERE state_key = ?",
            (state_key,),
        ).fetchone()
    if not row:
        return {"config": {}, "total_processed": 0, "total_created": 0, "total_linked": 0, "batch_number": 0}
    return {
        "config": json.loads(row[0] or "{}"),
        "total_processed": int(row[1] or 0),
        "total_created": int(row[2] or 0),
        "total_linked": int(row[3] or 0),
        "batch_number": int(row[4] or 0),
    }


def _save_state(state_key: str, state: dict[str, Any]) -> None:
    _ensure_state_table()
    with db.get_conn() as conn:
        conn.execute(
            """
            INSERT INTO airtable_batch_state (state_key, config_json, total_processed, total_created, total_linked, batch_number, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(state_key) DO UPDATE SET
                config_json = excluded.config_json,
                total_processed = excluded.total_processed,
                total_created = excluded.total_created,
                total_linked = excluded.total_linked,
                batch_number = excluded.batch_number,
                updated_at = CURRENT_TIMESTAMP
            """,
            (
                state_key,
                json.dumps(state.get("config") or {}),
                int(state.get("total_processed") or 0),
                int(state.get("total_created") or 0),
                int(state.get("total_linked") or 0),
                int(state.get("batch_number") or 0),
            ),
        )


def _clear_state(state_key: str) -> None:
    _ensure_state_table()
    with db.get_conn() as conn:
        conn.execute("DELETE FROM airtable_batch_state WHERE state_key = ?", (state_key,))


def _get_airtable_token(user: Optional[dict], connectors: list[dict]) -> str:
    env_tok = (os.getenv("AIRTABLE_TOKEN") or "").strip()
    if env_tok:
        return env_tok

    cand_conns = list(connectors or [])
    if not cand_conns and user:
        all_conns = db.list_mcp_connectors(user["id"], include_secrets=False) or []
        ids = [
            int(c["id"])
            for c in all_conns
            if c.get("enabled") and ("airtable" in (c.get("name") or "").lower() or "airtable" in (c.get("url") or "").lower())
        ]
        if ids:
            cand_conns = db.get_mcp_connectors_by_ids(
                ids[:1], user["id"], is_admin=bool(user.get("role") == "admin")
            ) or []

    for c in cand_conns:
        if "airtable" not in (c.get("name") or "").lower() and "airtable" not in (c.get("url") or "").lower():
            continue
        cid = c.get("id")
        if cid is not None:
            oauth = db.get_mcp_oauth_state(int(cid))
            tok = ((oauth.get("tokens") or {}).get("access_token") or "").strip()
            if tok:
                return tok
        auth_hdr = str((c.get("headers") or {}).get("Authorization") or "")
        if auth_hdr.lower().startswith("bearer "):
            return auth_hdr[7:].strip()
    return ""


class _AirtableAPI:
    def __init__(self, token: str):
        self.session = requests.Session()
        self.session.headers.update({"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
        self._last_req = 0.0

    def _req(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        for attempt in range(6):
            elapsed = time.monotonic() - self._last_req
            if elapsed < 0.22:
                time.sleep(0.22 - elapsed)
            self._last_req = time.monotonic()
            res = self.session.request(method, f"{API_ROOT}{path}", timeout=60, **kwargs)
            if res.status_code == 429:
                time.sleep(min(30, 2 ** attempt))
                continue
            if not res.ok:
                raise RuntimeError(f"Airtable API {res.status_code}: {res.text[:350]}")
            return res.json()
        raise RuntimeError("Airtable API rate limit persisted after retries.")

    def list_tables(self, base_id: str) -> list[dict[str, Any]]:
        return self._req("GET", f"/meta/bases/{base_id}/tables").get("tables") or []

    def fetch_records(
        self,
        base_id: str,
        table_id: str,
        fields: list[str],
        formula: str = "",
        limit: Optional[int] = None,
        progress_cb: Any = None,
    ) -> tuple[list[dict[str, Any]], bool]:
        records: list[dict[str, Any]] = []
        offset: Optional[str] = None
        has_more = False
        while True:
            params: list[tuple[str, str]] = [("pageSize", "100")]
            for f in fields:
                params.append(("fields[]", f))
            if formula:
                params.append(("filterByFormula", formula))
            if offset:
                params.append(("offset", offset))
            data = self._req("GET", f"/{base_id}/{table_id}", params=params)
            batch = data.get("records") or []
            records.extend(batch)
            if progress_cb:
                progress_cb(len(records))
            offset = data.get("offset")
            if limit is not None and len(records) >= limit:
                records = records[:limit]
                has_more = bool(offset) or len(batch) == 100
                break
            if not offset:
                break
        return records, has_more

    def batch_create(self, base_id: str, table_id: str, rows: list[dict[str, Any]], progress_cb: Any = None) -> list[dict[str, Any]]:
        created: list[dict[str, Any]] = []
        for i in range(0, len(rows), 10):
            payload = {"records": [{"fields": r} for r in rows[i : i + 10]], "typecast": True}
            res = self._req("POST", f"/{base_id}/{table_id}", json=payload)
            created.extend(res.get("records") or [])
            if progress_cb and (i + 10) % 200 == 0:
                progress_cb(len(created), len(rows))
        return created

    def batch_patch(self, base_id: str, table_id: str, updates: list[dict[str, Any]], progress_cb: Any = None) -> None:
        for i in range(0, len(updates), 10):
            payload = {"records": updates[i : i + 10], "typecast": True}
            self._req("PATCH", f"/{base_id}/{table_id}", json=payload)
            if progress_cb and (i + 10) % 200 == 0:
                progress_cb(min(i + 10, len(updates)), len(updates))


def _format_table_schema(tbl: dict[str, Any]) -> str:
    lines = [f"### {tbl['name']} (`{tbl['id']}`)"]
    for f in tbl.get("fields") or []:
        opts = f.get("options") or {}
        detail = ""
        if f["type"] == "formula":
            detail = f" — formula: `{opts.get('formula', '')}`"
        elif f["type"] in ("rollup", "multipleLookupValues"):
            detail = f" — link: `{opts.get('recordLinkFieldId', '')}`, target: `{opts.get('fieldIdInLinkedTable', '')}`"
        elif f["type"] == "multipleRecordLinks":
            detail = f" — linked table: `{opts.get('linkedTableId', '')}`"
        lines.append(f"- **{f['name']}** (`{f['type']}`){detail}")
    return "\n".join(lines)


def _auto_detect_sync_fields(tables: list[dict[str, Any]], donations_table_id: str, overrides: dict[str, str]) -> dict[str, str]:
    by_id = {t["id"]: t for t in tables}
    don_tbl = by_id.get(donations_table_id)
    if not don_tbl:
        return overrides

    unique_tbl_id = overrides.get("unique_table") or ""
    link_field = overrides.get("link_field") or ""
    key_field = overrides.get("key_field") or ""

    if not unique_tbl_id:
        for t in tables:
            if t["id"] != donations_table_id and "unique" in t["name"].lower():
                unique_tbl_id = t["id"]
                break

    if not link_field:
        for f in don_tbl.get("fields") or []:
            if f["type"] == "multipleRecordLinks":
                linked = (f.get("options") or {}).get("linkedTableId")
                if not unique_tbl_id or linked == unique_tbl_id:
                    link_field = f["name"]
                    unique_tbl_id = unique_tbl_id or (linked or "")
                    break

    if not key_field:
        for candidate in ("Email", "Donor Email", "Email ID", "Phone", "Mobile", "PAN", "Donor ID", "Name"):
            for f in don_tbl.get("fields") or []:
                if f["name"].strip().lower() == candidate.lower():
                    key_field = f["name"]
                    break
            if key_field:
                break

    return {
        "base_id": overrides.get("base_id") or "",
        "donations_table": donations_table_id,
        "unique_table": unique_tbl_id,
        "key_field": key_field,
        "unique_key_field": overrides.get("unique_key_field") or key_field,
        "link_field": link_field,
    }


def _parse_prompt_params(prompt: str, saved_cfg: dict[str, Any]) -> dict[str, Any]:
    urls = _URL_RE.findall(prompt)
    low = prompt.lower()
    kv: dict[str, str] = {}
    for m in re.finditer(r"(key|unique|link|batch|unique_key)\s*[:=]\s*([^\n,;]+)", prompt, re.IGNORECASE):
        kv[m.group(1).lower()] = m.group(2).strip().strip("\"'")

    batch_size = int(kv["batch"]) if kv.get("batch", "").isdigit() else int(saved_cfg.get("batch_size") or DEFAULT_BATCH_SIZE)
    batch_size = max(100, min(10000, batch_size))

    return {
        "urls": urls,
        "is_reset": "reset" in low,
        "is_inspect": any(w in low for w in ("inspect", "analy", "schema", "compare", "formula", "column")),
        "is_sync": any(w in low for w in ("sync", "next", "continue", "batch", "run", "start", "10000")),
        "batch_size": batch_size,
        "key_field": kv.get("key") or saved_cfg.get("key_field") or "",
        "unique_table": kv.get("unique") or saved_cfg.get("unique_table") or "",
        "unique_key_field": kv.get("unique_key") or saved_cfg.get("unique_key_field") or "",
        "link_field": kv.get("link") or saved_cfg.get("link_field") or "",
    }


def handle_message(
    user_prompt: str,
    history: Optional[list[dict]],
    cfg: dict[str, Any],
    user: Optional[dict],
    connectors: list[dict],
    chat_id: Optional[str | int],
    progress_id: Optional[str] = None,
) -> Optional[tuple[str, list[dict]]]:
    if not is_airtable_skill(cfg):
        return None

    state_key = f"chat:{chat_id}" if chat_id is not None else f"user:{user['id'] if user else 'anon'}"
    parsed = _parse_prompt_params(user_prompt, _load_state(state_key).get("config") or {})
    if parsed["is_reset"]:
        _clear_state(state_key)
        return "Batch sync state reset. Paste your Airtable base/table link (or `sync`) to start from Batch 1.", []

    token = _get_airtable_token(user, connectors)
    if not token:
        return (
            "Airtable is not connected yet. Connect **Airtable MCP** via OAuth in **MCP Connectors** "
            "(or set `AIRTABLE_TOKEN` in `.env`) and retry.",
            [],
        )

    api = _AirtableAPI(token)
    state = _load_state(state_key)
    saved_cfg = state["config"]
    urls = parsed["urls"]

    # Determine bases/tables
    if len(urls) >= 2 and parsed["is_inspect"] and not ("next" in user_prompt.lower() or "continue" in user_prompt.lower()):
        old_base, _ = urls[0]
        new_base, new_tbl = urls[1]
        emit_progress(progress_id, {"primary": "Inspecting Airtable schemas", "secondary": f"{old_base} vs {new_base}", "kind": "read"})
        old_tables = api.list_tables(old_base)
        new_tables = api.list_tables(new_base)

        detected = _auto_detect_sync_fields(
            new_tables,
            new_tbl or (new_tables[0]["id"] if new_tables else ""),
            {
                "base_id": new_base,
                "key_field": parsed["key_field"],
                "unique_table": parsed["unique_table"],
                "unique_key_field": parsed["unique_key_field"],
                "link_field": parsed["link_field"],
            },
        )
        detected["batch_size"] = parsed["batch_size"]
        state["config"] = detected
        _save_state(state_key, state)

        old_md = "\n\n".join(_format_table_schema(t) for t in old_tables[:6])
        new_md = "\n\n".join(_format_table_schema(t) for t in new_tables[:6])
        reply = (
            f"## Schema Comparison\n\n### Last Year (`{old_base}`)\n{old_md}\n\n"
            f"### This Year (`{new_base}`)\n{new_md}\n\n"
            f"---\n**Ready for Batch 1 (up to {detected['batch_size']:,} unlinked records):**\n"
            f"- Donations table: `{detected['donations_table']}`\n"
            f"- Unique Donor table: `{detected['unique_table'] or '(not detected — pass unique: tbl...)'}`\n"
            f"- Key field: `{detected['key_field'] or '(not detected — pass key: FieldName)'}`\n"
            f"- Link field: `{detected['link_field'] or '(not detected — pass link: FieldName)'}`\n\n"
            f"Reply **`run batch`** (or specify `key: ... link: ... unique: ...`) to process the first **10,000** records."
        )
        return reply, [{"title": "Airtable Meta API", "action": "Inspected base schemas"}]

    target_base = (urls[-1][0] if urls else "") or saved_cfg.get("base_id") or ""
    target_don_tbl = (urls[-1][1] if urls and urls[-1][1] else "") or saved_cfg.get("donations_table") or ""
    if not target_base:
        return (
            "Please paste your Airtable table URL (e.g. `https://airtable.com/app.../tbl...`) so I know which base and table to sync in 10,000-record batches.",
            [],
        )

    emit_progress(progress_id, {"primary": "Reading Airtable table metadata", "secondary": target_base, "kind": "read"})
    tables = api.list_tables(target_base)
    if not target_don_tbl and tables:
        target_don_tbl = tables[0]["id"]

    cfg_sync = _auto_detect_sync_fields(
        tables,
        target_don_tbl,
        {
            "base_id": target_base,
            "key_field": parsed["key_field"] or saved_cfg.get("key_field") or "",
            "unique_table": parsed["unique_table"] or saved_cfg.get("unique_table") or "",
            "unique_key_field": parsed["unique_key_field"] or saved_cfg.get("unique_key_field") or "",
            "link_field": parsed["link_field"] or saved_cfg.get("link_field") or "",
        },
    )
    cfg_sync["batch_size"] = parsed["batch_size"]
    state["config"] = cfg_sync
    _save_state(state_key, state)

    missing = [k for k in ("unique_table", "key_field", "link_field") if not cfg_sync.get(k)]
    if missing:
        tbl_list = "\n".join(f"- **{t['name']}** (`{t['id']}`)" for t in tables)
        return (
            f"Could not auto-detect: **{', '.join(missing)}** in base `{target_base}`.\n\n"
            f"Available tables:\n{tbl_list}\n\n"
            f"Reply with e.g. `unique: tblXXXX key: Email link: Unique Donor` to run the first 10,000-record batch.",
            [],
        )

    batch_size = int(cfg_sync["batch_size"])
    key_field = cfg_sync["key_field"]
    unique_key_field = cfg_sync["unique_key_field"] or key_field
    link_field = cfg_sync["link_field"]
    unique_table = cfg_sync["unique_table"]

    emit_progress(progress_id, {"primary": "Loading existing unique donors", "secondary": unique_table, "kind": "read"})
    existing_donors, _ = api.fetch_records(target_base, unique_table, fields=[unique_key_field])
    donor_id_by_key: dict[str, str] = {}
    for rec in existing_donors:
        val = str((rec.get("fields") or {}).get(unique_key_field) or "").strip().lower()
        if val:
            donor_id_by_key[val] = rec["id"]

    formula = f"LEN({{{link_field}}} & '') = 0"
    emit_progress(progress_id, {"primary": f"Fetching next {batch_size:,} unlinked donations", "secondary": target_don_tbl, "kind": "read"})
    donations, has_more = api.fetch_records(
        target_base,
        target_don_tbl,
        fields=[key_field, link_field],
        formula=formula,
        limit=batch_size,
        progress_cb=lambda n: emit_progress(
            progress_id, {"primary": f"Fetching unlinked donations ({n:,}/{batch_size:,})", "secondary": target_don_tbl, "kind": "read"}
        )
        if n % 500 == 0
        else None,
    )

    if not donations:
        return (
            f"All donation records in `{target_don_tbl}` are already linked to `{unique_table}`.\n\n"
            f"**Cumulative totals:** {state['total_processed']:,} processed · {state['total_created']:,} unique donors created · {state['total_linked']:,} donations linked.",
            [],
        )

    missing_keys: list[str] = []
    seen_missing: set[str] = set()
    for rec in donations:
        raw = str((rec.get("fields") or {}).get(key_field) or "").strip()
        norm = raw.lower()
        if norm and norm not in donor_id_by_key and norm not in seen_missing:
            seen_missing.add(norm)
            missing_keys.append(raw)

    created_count = 0
    if missing_keys:
        emit_progress(progress_id, {"primary": f"Creating {len(missing_keys):,} new unique donors", "secondary": unique_table, "kind": "run"})
        created = api.batch_create(
            target_base,
            unique_table,
            [{unique_key_field: k} for k in missing_keys],
            progress_cb=lambda done, tot: emit_progress(
                progress_id, {"primary": f"Creating unique donors ({done:,}/{tot:,})", "secondary": unique_table, "kind": "run"}
            ),
        )
        created_count = len(created)
        for rec in created:
            val = str((rec.get("fields") or {}).get(unique_key_field) or "").strip().lower()
            if val:
                donor_id_by_key[val] = rec["id"]

    updates: list[dict[str, Any]] = []
    for rec in donations:
        norm = str((rec.get("fields") or {}).get(key_field) or "").strip().lower()
        donor_id = donor_id_by_key.get(norm)
        if donor_id:
            updates.append({"id": rec["id"], "fields": {link_field: [donor_id]}})

    if updates:
        emit_progress(progress_id, {"primary": f"Linking {len(updates):,} donations", "secondary": target_don_tbl, "kind": "run"})
        api.batch_patch(
            target_base,
            target_don_tbl,
            updates,
            progress_cb=lambda done, tot: emit_progress(
                progress_id, {"primary": f"Linking donations ({done:,}/{tot:,})", "secondary": target_don_tbl, "kind": "run"}
            ),
        )

    state["batch_number"] += 1
    state["total_processed"] += len(donations)
    state["total_created"] += created_count
    state["total_linked"] += len(updates)
    _save_state(state_key, state)

    next_hint = (
        f"More unlinked records remain. Reply **`next`** to run Batch {state['batch_number'] + 1} (next {batch_size:,} records)."
        if has_more or len(donations) >= batch_size
        else "All unlinked records in this table are now processed!"
    )
    summary = (
        f"## Batch {state['batch_number']} Complete\n"
        f"- **Unlinked donations fetched:** {len(donations):,}\n"
        f"- **New unique donors created:** {created_count:,}\n"
        f"- **Donations linked:** {len(updates):,}\n\n"
        f"**Cumulative totals:** {state['total_processed']:,} processed · {state['total_created']:,} created · {state['total_linked']:,} linked.\n\n"
        f"{next_hint}"
    )
    return summary, [{"title": f"Airtable Batch {state['batch_number']}", "action": f"Synced {len(updates):,} donations"}]
