"""Lightweight PostgreSQL compatibility wrapper matching sqlite3.Connection ergonomics."""
from __future__ import annotations

import re
from typing import Any, Iterable, Optional

import psycopg
from psycopg.rows import dict_row

_AUTOINC_RE = re.compile(r"\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b", re.I)
_INSERT_OR_IGNORE_RE = re.compile(r"^\s*INSERT\s+OR\s+IGNORE\s+INTO\b", re.I)
_INSERT_RE = re.compile(r"^\s*INSERT\s+INTO\b", re.I)
_PRAGMA_TABLE_INFO_RE = re.compile(r"^\s*PRAGMA\s+table_info\(\s*['\"]?([A-Za-z0-9_]+)['\"]?\s*\)\s*;?\s*$", re.I)
_PRAGMA_RE = re.compile(r"^\s*PRAGMA\b", re.I)


class PgRow(dict):
    """Dict row that also supports integer indexing like sqlite3.Row."""

    def __getitem__(self, key: Any) -> Any:
        if isinstance(key, int):
            return list(self.values())[key]
        return super().__getitem__(key)


def _replace_qmarks(sql: str) -> str:
    """Replace SQLite '?' placeholders outside quoted strings with '%s'."""
    out: list[str] = []
    in_single = False
    in_double = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'" and not in_double:
            if in_single and i + 1 < n and sql[i + 1] == "'":
                out.append("''")
                i += 2
                continue
            in_single = not in_single
            out.append(ch)
        elif ch == '"' and not in_single:
            in_double = not in_double
            out.append(ch)
        elif ch == "?" and not in_single and not in_double:
            out.append("%s")
        elif ch == "%" and not in_single and not in_double:
            out.append("%%")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def _split_sql(script: str) -> list[str]:
    """Split a multi-statement SQL script on ';' outside quoted strings."""
    stmts: list[str] = []
    buf: list[str] = []
    in_single = False
    in_double = False
    i = 0
    n = len(script)
    while i < n:
        ch = script[i]
        if ch == "'" and not in_double:
            if in_single and i + 1 < n and script[i + 1] == "'":
                buf.append("''")
                i += 2
                continue
            in_single = not in_single
            buf.append(ch)
        elif ch == '"' and not in_single:
            in_double = not in_double
            buf.append(ch)
        elif ch == ";" and not in_single and not in_double:
            stmt = "".join(buf).strip()
            if stmt:
                stmts.append(stmt)
            buf = []
        else:
            buf.append(ch)
        i += 1
    tail = "".join(buf).strip()
    if tail:
        stmts.append(tail)
    return stmts


def _translate_sql(sql: str) -> tuple[str, bool]:
    """Translate a single SQLite SQL statement to PostgreSQL. Returns (sql, auto_returning)."""
    s = _AUTOINC_RE.sub("BIGSERIAL PRIMARY KEY", sql.strip())
    s = _replace_qmarks(s)
    is_ignore = bool(_INSERT_OR_IGNORE_RE.match(s))
    if is_ignore:
        s = _INSERT_OR_IGNORE_RE.sub("INSERT INTO", s, count=1)
        if not re.search(r"\bON\s+CONFLICT\b", s, re.I):
            s = s.rstrip(";") + " ON CONFLICT DO NOTHING"
    auto_returning = False
    if _INSERT_RE.match(s) and not re.search(r"\bRETURNING\b", s, re.I):
        s = s.rstrip(";") + " RETURNING *"
        auto_returning = True
    return s, auto_returning


class PgCursorWrapper:
    """Wraps a psycopg cursor to expose sqlite3.Cursor-compatible attributes."""

    def __init__(self, rows: Optional[list[PgRow]] = None, lastrowid: Optional[int] = None, rowcount: int = 0, description: Any = None):
        self._rows = rows or []
        self._idx = 0
        self.lastrowid = lastrowid
        self.rowcount = rowcount
        self.description = description

    def fetchone(self) -> Optional[PgRow]:
        if self._idx >= len(self._rows):
            return None
        row = self._rows[self._idx]
        self._idx += 1
        return row

    def fetchall(self) -> list[PgRow]:
        rest = self._rows[self._idx :]
        self._idx = len(self._rows)
        return rest

    def fetchmany(self, size: int = 1) -> list[PgRow]:
        chunk = self._rows[self._idx : self._idx + size]
        self._idx += len(chunk)
        return chunk

    def __iter__(self):
        return iter(self.fetchall())


class PgConnectionWrapper:
    """Wraps a psycopg.Connection with sqlite3.Connection-compatible methods."""

    def __init__(self, dsn: str):
        self._conn = psycopg.connect(dsn, row_factory=dict_row)

    def __enter__(self) -> "PgConnectionWrapper":
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        try:
            if exc_type is None:
                self._conn.commit()
            else:
                self._conn.rollback()
        finally:
            self._conn.close()

    def execute(self, sql: str, params: Iterable[Any] = ()) -> PgCursorWrapper:
        m = _PRAGMA_TABLE_INFO_RE.match(sql)
        if m:
            tbl = m.group(1)
            with self._conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT
                        (ordinal_position - 1) AS cid,
                        column_name AS name,
                        data_type AS type,
                        CASE WHEN is_nullable = 'NO' THEN 1 ELSE 0 END AS notnull,
                        column_default AS dflt_value,
                        0 AS pk
                    FROM information_schema.columns
                    WHERE table_schema = current_schema() AND table_name = %s
                    ORDER BY ordinal_position
                    """,
                    (tbl,),
                )
                rows = [PgRow(r) for r in cur.fetchall()]
                return PgCursorWrapper(rows=rows, rowcount=len(rows))
        if _PRAGMA_RE.match(sql):
            return PgCursorWrapper()

        pg_sql, auto_returning = _translate_sql(sql)
        p = tuple(params) if not isinstance(params, tuple) else params
        with self._conn.cursor() as cur:
            cur.execute(pg_sql, p if p else None)
            rowcount = cur.rowcount
            lastrowid = None
            rows: list[PgRow] = []
            desc = None
            if cur.description is not None:
                fetched = [PgRow(r) for r in cur.fetchall()]
                if auto_returning:
                    if fetched and "id" in fetched[0]:
                        lastrowid = fetched[0]["id"]
                else:
                    rows = fetched
                    desc = cur.description
            return PgCursorWrapper(rows=rows, lastrowid=lastrowid, rowcount=rowcount, description=desc)

    def executemany(self, sql: str, seq_of_params: Iterable[Iterable[Any]]) -> PgCursorWrapper:
        pg_sql, _ = _translate_sql(sql)
        with self._conn.cursor() as cur:
            cur.executemany(pg_sql, [tuple(p) for p in seq_of_params])
            return PgCursorWrapper(rowcount=cur.rowcount)

    def executescript(self, script: str) -> None:
        for stmt in _split_sql(script):
            self.execute(stmt)

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()
