"""Admin schema explorer and SQL console helpers for chandra.db.

- describe_schema(): every table/view with columns, indexes, foreign keys and row counts.
- run_sql(): runs ONE SQL statement. Read statements return rows; write statements
  (CREATE/INSERT/UPDATE/...) take an automatic backup of the database first.
Core app tables are protected from DROP / destructive ALTER so the app can't be broken by accident.
"""
import re
import sqlite3
import time
from datetime import datetime
from pathlib import Path

from backend.db.core import DB_PATH, get_db

MAX_ROWS = 500
BACKUP_DIR = DB_PATH.parent / "data" / "db_backups"
KEEP_BACKUPS = 15

CORE_TABLES = {
    "users", "api_keys", "extractions", "skilled_models", "chat_messages", "cloud_models",
    "mcp_connectors", "dots", "dot_spaces", "dot_space_messages", "sqlite_sequence",
}

_READ_RE = re.compile(r"^\s*(select|with|pragma|explain|values)\b", re.I)
_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _q(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def describe_schema() -> dict:
    with get_db() as conn:
        objs = conn.execute(
            "SELECT type, name, sql FROM sqlite_master "
            "WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
        ).fetchall()
        tables = []
        for o in objs:
            name = o["name"]
            cols = [
                {
                    "cid": c["cid"], "name": c["name"], "type": c["type"] or "",
                    "notnull": bool(c["notnull"]), "default": c["dflt_value"], "pk": int(c["pk"] or 0),
                }
                for c in conn.execute(f"PRAGMA table_info({_q(name)})").fetchall()
            ]
            fks = [
                {"from": f["from"], "table": f["table"], "to": f["to"]}
                for f in conn.execute(f"PRAGMA foreign_key_list({_q(name)})").fetchall()
            ]
            idx = []
            for i in conn.execute(f"PRAGMA index_list({_q(name)})").fetchall():
                icols = [r["name"] for r in conn.execute(f"PRAGMA index_info({_q(i['name'])})").fetchall()]
                idx.append({"name": i["name"], "unique": bool(i["unique"]), "columns": icols})
            try:
                count = conn.execute(f"SELECT count(*) FROM {_q(name)}").fetchone()[0]
            except sqlite3.Error:
                count = None
            tables.append({
                "name": name, "type": o["type"], "sql": o["sql"] or "", "columns": cols,
                "foreign_keys": fks, "indexes": idx, "row_count": count, "core": name in CORE_TABLES,
            })
    return {"ok": True, "database": DB_PATH.name, "tables": tables}


def _guard(sql: str) -> None:
    s = re.sub(r"--[^\n]*|/\*.*?\*/", " ", sql, flags=re.S).strip().rstrip(";").strip()
    if not s:
        raise ValueError("Write a SQL statement first.")
    if ";" in s and sqlite3.complete_statement(s.split(";", 1)[0] + ";") and s.split(";", 1)[1].strip():
        raise ValueError("Run one statement at a time.")
    low = s.lower()
    m = re.match(r"drop\s+table\s+(?:if\s+exists\s+)?[\"`\[]?([A-Za-z0-9_]+)", low)
    if m and m.group(1) in CORE_TABLES:
        raise ValueError(f"'{m.group(1)}' is a core Loomi table and can't be dropped from here.")
    m = re.match(r"alter\s+table\s+[\"`\[]?([A-Za-z0-9_]+)[\"`\]]?\s+(drop|rename)\b", low)
    if m and m.group(1) in CORE_TABLES:
        raise ValueError(f"'{m.group(1)}' is a core Loomi table; dropping or renaming its columns is blocked.")
    if re.match(r"(attach|detach|vacuum\s+into)\b", low):
        raise ValueError("ATTACH / DETACH / VACUUM INTO are not allowed.")


def _backup() -> str:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    dest = BACKUP_DIR / f"chandra-{datetime.now().strftime('%Y%m%d-%H%M%S')}.db"
    src = sqlite3.connect(str(DB_PATH), timeout=30.0)
    try:
        out = sqlite3.connect(str(dest))
        with out:
            src.backup(out)
        out.close()
    finally:
        src.close()
    olds = sorted(BACKUP_DIR.glob("chandra-*.db"))
    for p in olds[:-KEEP_BACKUPS]:
        p.unlink(missing_ok=True)
    return dest.name


def run_sql(sql: str) -> dict:
    _guard(sql)
    is_read = bool(_READ_RE.match(re.sub(r"--[^\n]*|/\*.*?\*/", " ", sql, flags=re.S)))
    backup = None if is_read else _backup()
    t0 = time.time()
    with get_db() as conn:
        cur = conn.execute(sql.strip().rstrip(";"))
        if cur.description:
            cols = [d[0] for d in cur.description]
            raw = cur.fetchmany(MAX_ROWS + 1)
            rows = [[r[c] if not isinstance(r[c], bytes) else f"<{len(r[c])} bytes>" for c in range(len(cols))] for r in raw[:MAX_ROWS]]
            return {
                "ok": True, "kind": "rows", "columns": cols, "rows": rows,
                "truncated": len(raw) > MAX_ROWS, "took_ms": round((time.time() - t0) * 1000, 1), "backup": backup,
            }
        return {
            "ok": True, "kind": "write", "changes": cur.rowcount if cur.rowcount >= 0 else 0,
            "took_ms": round((time.time() - t0) * 1000, 1), "backup": backup,
        }


def valid_identifier(name: str) -> bool:
    return bool(_IDENT_RE.match(name or ""))
