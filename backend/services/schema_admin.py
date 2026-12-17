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

from backend.db.core import DB_PATH, get_db, is_postgres

MAX_ROWS = 500
BACKUP_DIR = DB_PATH.parent / "data" / "db_backups"
KEEP_BACKUPS = 15

CORE_TABLES = {
    "users", "api_keys", "extractions", "skilled_models", "chat_messages", "cloud_models",
    "mcp_connectors", "dots", "dot_spaces", "dot_space_messages", "error_logs",
    "home_visit_extractions", "fee_request_extractions", "college_extractions", "zoho_pipelines",
    "training_examples", "training_runs", "sqlite_sequence",
}

_READ_RE = re.compile(r"^\s*(select|with|pragma|explain|values)\b", re.I)
_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _q(name: str) -> str:
    return '"' + str(name).replace('"', '""') + '"'


def _describe_schema_pg() -> dict:
    with get_db() as conn:
        objs = conn.execute(
            "SELECT table_type, table_name FROM information_schema.tables "
            "WHERE table_schema = 'public' AND table_type IN ('BASE TABLE', 'VIEW') "
            "ORDER BY table_type, table_name"
        ).fetchall()
        tables = []
        for o in objs:
            name = o["table_name"]
            typ = "view" if o["table_type"] == "VIEW" else "table"
            pk_rows = conn.execute(
                "SELECT kcu.column_name FROM information_schema.table_constraints tc "
                "JOIN information_schema.key_column_usage kcu "
                "ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema "
                "WHERE tc.table_schema = 'public' AND tc.table_name = ? AND tc.constraint_type = 'PRIMARY KEY'",
                (name,),
            ).fetchall()
            pk_cols = {r["column_name"] for r in pk_rows}
            col_rows = conn.execute(
                "SELECT ordinal_position, column_name, data_type, is_nullable, column_default "
                "FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ? "
                "ORDER BY ordinal_position",
                (name,),
            ).fetchall()
            cols = [
                {
                    "cid": int(c["ordinal_position"]) - 1,
                    "name": c["column_name"],
                    "type": c["data_type"] or "",
                    "notnull": c["is_nullable"] == "NO",
                    "default": c["column_default"],
                    "pk": 1 if c["column_name"] in pk_cols else 0,
                }
                for c in col_rows
            ]
            fk_rows = conn.execute(
                "SELECT kcu.column_name AS from_col, ccu.table_name AS to_table, ccu.column_name AS to_col "
                "FROM information_schema.table_constraints tc "
                "JOIN information_schema.key_column_usage kcu "
                "ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema "
                "JOIN information_schema.constraint_column_usage ccu "
                "ON tc.constraint_name = ccu.constraint_name AND tc.table_schema = ccu.table_schema "
                "WHERE tc.table_schema = 'public' AND tc.table_name = ? AND tc.constraint_type = 'FOREIGN KEY'",
                (name,),
            ).fetchall()
            fks = [{"from": f["from_col"], "table": f["to_table"], "to": f["to_col"]} for f in fk_rows]
            idx_rows = conn.execute(
                "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = ?",
                (name,),
            ).fetchall()
            idx = [
                {"name": i["indexname"], "unique": "UNIQUE INDEX" in (i["indexdef"] or "").upper(), "columns": []}
                for i in idx_rows
            ]
            try:
                count = conn.execute(f"SELECT count(*) AS cnt FROM {_q(name)}").fetchone()["cnt"]
            except Exception:
                count = None
            tables.append({
                "name": name, "type": typ, "sql": "", "columns": cols,
                "foreign_keys": fks, "indexes": idx, "row_count": count, "core": name in CORE_TABLES,
            })
    return {"ok": True, "database": "postgres", "tables": tables}


def describe_schema() -> dict:
    if is_postgres():
        return _describe_schema_pg()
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


def _backup() -> str | None:
    if is_postgres():
        return None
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


def _table_meta(conn, table: str) -> list[dict]:
    if not valid_identifier(table):
        raise ValueError("Invalid table name")
    if is_postgres():
        row = conn.execute(
            "SELECT table_type FROM information_schema.tables "
            "WHERE table_schema = 'public' AND table_type IN ('BASE TABLE','VIEW') AND table_name = ?",
            (table,),
        ).fetchone()
        if not row:
            raise ValueError(f"Table '{table}' not found")
        return [
            {"name": r["column_name"], "type": r["data_type"]}
            for r in conn.execute(
                "SELECT column_name, data_type FROM information_schema.columns "
                "WHERE table_schema = 'public' AND table_name = ? ORDER BY ordinal_position",
                (table,),
            ).fetchall()
        ]
    row = conn.execute(
        "SELECT type FROM sqlite_master WHERE type IN ('table','view') AND name = ?",
        (table,),
    ).fetchone()
    if not row:
        raise ValueError(f"Table '{table}' not found")
    return [dict(r) for r in conn.execute(f"PRAGMA table_info({_q(table)})").fetchall()]


def list_table_rows(
    table: str,
    limit: int = 100,
    offset: int = 0,
    search: str = "",
    sort_col: str = "",
    sort_dir: str = "desc",
) -> dict:
    limit = max(1, min(int(limit or 100), 500))
    offset = max(0, int(offset or 0))
    direction = "ASC" if str(sort_dir).lower() == "asc" else "DESC"
    with get_db() as conn:
        cols_info = _table_meta(conn, table)
        col_names = [c["name"] for c in cols_info]
        where_sql = ""
        params: list = []
        q_str = (search or "").strip()
        if q_str and col_names:
            likes = " OR ".join(f"CAST({_q(c)} AS TEXT) LIKE ?" for c in col_names)
            where_sql = f"WHERE ({likes})"
            params.extend([f"%{q_str}%"] * len(col_names))

        pg = is_postgres()
        fallback_col = col_names[0] if (pg and col_names) else "rowid"
        order_col = sort_col if sort_col in col_names else ("id" if "id" in col_names else fallback_col)
        order_expr = _q(order_col) if order_col in col_names else "rowid"
        total_row = conn.execute(f"SELECT count(*) AS cnt FROM {_q(table)} {where_sql}", params).fetchone()
        total = total_row["cnt"] if isinstance(total_row, dict) or hasattr(total_row, "keys") else total_row[0]

        if table == "extractions":
            sql = (
                f"SELECT e.*, coalesce(u.username, '') AS _username FROM extractions e "
                f"LEFT JOIN users u ON e.user_id = u.id "
                f"{where_sql.replace('CAST(', 'CAST(e.') if where_sql else ''} "
                f"ORDER BY e.{order_expr} {direction} LIMIT ? OFFSET ?"
            )
            # fallback cleanly if search references columns
            if where_sql:
                likes = " OR ".join(f"CAST(e.{_q(c)} AS TEXT) LIKE ?" for c in col_names)
                sql = (
                    f"SELECT e.*, coalesce(u.username, '') AS _username FROM extractions e "
                    f"LEFT JOIN users u ON e.user_id = u.id WHERE ({likes}) "
                    f"ORDER BY e.{order_expr} {direction} LIMIT ? OFFSET ?"
                )
        else:
            prefix = "* " if pg else "rowid AS _rowid, * "
            sql = f"SELECT {prefix}FROM {_q(table)} {where_sql} ORDER BY {order_expr} {direction} LIMIT ? OFFSET ?"

        rows_raw = conn.execute(sql, [*params, limit, offset]).fetchall()
        rows = []
        for r in rows_raw:
            d = {}
            for k in r.keys():
                v = r[k]
                d[k] = f"<{len(v)} bytes>" if isinstance(v, bytes) else v
            rows.append(d)
        return {"ok": True, "table": table, "total": total, "rows": rows, "limit": limit, "offset": offset}


def insert_table_row(table: str, values: dict) -> dict:
    with get_db() as conn:
        cols_info = _table_meta(conn, table)
        valid_cols = {c["name"] for c in cols_info}
        clean = {k: (None if v == "" else v) for k, v in (values or {}).items() if k in valid_cols}
        if not clean:
            raise ValueError("Provide at least one column value to insert.")
        _backup()
        cols_sql = ", ".join(_q(k) for k in clean)
        marks = ", ".join("?" for _ in clean)
        cur = conn.execute(f"INSERT INTO {_q(table)} ({cols_sql}) VALUES ({marks})", list(clean.values()))
        return {"ok": True, "id": cur.lastrowid}


def delete_table_row(table: str, row_id: int) -> bool:
    with get_db() as conn:
        cols_info = _table_meta(conn, table)
        col_names = {c["name"] for c in cols_info}
        key_col = "id" if "id" in col_names else "rowid"
        _backup()
        cur = conn.execute(f"DELETE FROM {_q(table)} WHERE {key_col} = ?", (row_id,))
        return cur.rowcount > 0


def update_table_row(table: str, row_id: int, values: dict) -> dict:
    with get_db() as conn:
        cols_info = _table_meta(conn, table)
        valid_cols = {c["name"] for c in cols_info}
        key_col = "id" if "id" in valid_cols else "rowid"
        clean = {k: v for k, v in (values or {}).items() if k in valid_cols and k != key_col}
        if not clean:
            raise ValueError("No editable columns provided to update.")
        _backup()
        sets = ", ".join(f"{_q(k)} = ?" for k in clean)
        cur = conn.execute(
            f"UPDATE {_q(table)} SET {sets} WHERE {key_col} = ?",
            [*clean.values(), row_id],
        )
        if cur.rowcount == 0:
            raise ValueError(f"Row {row_id} not found in '{table}'.")
        return {"ok": True, "updated": cur.rowcount}
