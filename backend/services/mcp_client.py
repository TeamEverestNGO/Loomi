"""Async/sync MCP client bridge for Streamable HTTP and SSE servers (Zoho MCP, Notion MCP, custom)."""
import asyncio
from concurrent.futures import Future, ThreadPoolExecutor
import contextlib
import json
import re
import threading
from typing import Any, Callable, Coroutine, Iterator, Optional

import anyio
import anyio.to_thread
from mcp import ClientSession
from mcp.client.sse import sse_client
from mcp.client.streamable_http import streamablehttp_client

import db
from backend.services.mcp_oauth import build_oauth_provider, ensure_fresh_token
from backend.services.zoho_files import enrich_with_attachments

_MAX_TOOL_RESULT_CHARS = 14000


def parse_mcp_ids(raw: Any) -> list[int]:
    """Normalize comma-separated, JSON-array, or list inputs into unique positive connector IDs."""
    if not raw:
        return []
    items: list[Any]
    if isinstance(raw, list):
        items = raw
    elif isinstance(raw, str):
        s = raw.strip()
        if not s:
            return []
        if s.startswith("["):
            try:
                parsed = json.loads(s)
                items = parsed if isinstance(parsed, list) else []
            except Exception:
                items = s.split(",")
        else:
            items = s.split(",")
    else:
        items = [raw]
    out: list[int] = []
    for item in items:
        s = str(item).strip()
        if s.isdigit():
            val = int(s)
            if val not in out:
                out.append(val)
    return out


def unwrap_exception(exc: BaseException) -> str:
    """Extract the root leaf message out of AnyIO ExceptionGroups."""
    cur: BaseException = exc
    while isinstance(cur, BaseExceptionGroup) and cur.exceptions:
        cur = cur.exceptions[0]
    return str(cur) or exc.__class__.__name__


def _run_coro(coro_factory: Callable[[], Coroutine[Any, Any, Any]]) -> Any:
    """Run an async MCP operation cleanly from synchronous FastAPI worker threads."""
    try:
        try:
            asyncio.get_running_loop()
            with ThreadPoolExecutor(max_workers=1) as pool:
                return pool.submit(lambda: anyio.run(coro_factory)).result()
        except RuntimeError:
            return anyio.run(coro_factory)
    except BaseException as exc:
        msg = unwrap_exception(exc)
        raise RuntimeError(msg) from exc


async def _open_and_run_once(
    url: str,
    transport: str,
    headers: Optional[dict[str, str]],
    fn: Callable[[ClientSession], Coroutine[Any, Any, Any]],
    auth: Any = None,
) -> Any:
    clean_headers = {str(k): str(v) for k, v in (headers or {}).items() if str(k).strip() and str(v).strip()} or None
    mode = (transport or "streamable_http").strip().lower()

    async def _try_streamable():
        async with streamablehttp_client(
            url=url,
            headers=clean_headers,
            auth=auth,
            timeout=25,
            sse_read_timeout=120,
        ) as (read_s, write_s, _):
            async with ClientSession(read_s, write_s) as session:
                await session.initialize()
                return await fn(session)

    async def _try_sse():
        async with sse_client(
            url=url,
            headers=clean_headers,
            auth=auth,
            timeout=15,
            sse_read_timeout=120,
        ) as (read_s, write_s):
            async with ClientSession(read_s, write_s) as session:
                await session.initialize()
                return await fn(session)

    if mode == "sse":
        return await _try_sse()
    if mode == "auto":
        try:
            return await _try_streamable()
        except Exception:
            return await _try_sse()
    return await _try_streamable()


async def _open_and_run(
    url: str,
    transport: str,
    headers: Optional[dict[str, str]],
    fn: Callable[[ClientSession], Coroutine[Any, Any, Any]],
    auth: Any = None,
) -> Any:
    """Connect and run `fn`. If the server rejects the saved login while connecting, renew it once and retry."""
    started = False

    async def _tracked(session: ClientSession) -> Any:
        nonlocal started
        started = True
        return await fn(session)

    try:
        return await _open_and_run_once(url, transport, headers, _tracked, auth=auth)
    except Exception as exc:
        connector_id = getattr(auth, "loomi_connector_id", None)
        if started or not connector_id or "OAuth session" not in unwrap_exception(exc):
            raise  # never repeat work that had already begun
        rejected = getattr(auth, "loomi_access_token", "")
        if not rejected or not await anyio.to_thread.run_sync(ensure_fresh_token, connector_id, url, rejected):
            raise
        new_auth = await anyio.to_thread.run_sync(build_oauth_provider, connector_id, url)
        return await _open_and_run_once(url, transport, headers, fn, auth=new_auth)


def _auth_for_connector(
    connector_id: Optional[int],
    url: str,
    auth_mode: Optional[str],
    headers: Optional[dict[str, str]],
) -> tuple[Optional[dict[str, str]], Any]:
    if (auth_mode or "").lower() == "oauth" and connector_id:
        return None, build_oauth_provider(connector_id, url)
    return headers, None


def discover_mcp_tools(
    url: str,
    transport: str = "streamable_http",
    headers: Optional[dict[str, str]] = None,
    connector_id: Optional[int] = None,
    auth_mode: Optional[str] = None,
) -> list[dict]:
    """Connect to an MCP server, initialize a session, and return normalized tool schemas."""
    clean_url = (url or "").strip()
    if not clean_url:
        raise ValueError("MCP server URL is required")
    eff_headers, auth_provider = _auth_for_connector(connector_id, clean_url, auth_mode, headers)

    async def _run():
        async def _list(session: ClientSession) -> list[dict]:
            res = await session.list_tools()
            tools: list[dict] = []
            for t in getattr(res, "tools", []) or []:
                schema = getattr(t, "inputSchema", None) or {"type": "object", "properties": {}}
                if not isinstance(schema, dict):
                    schema = {"type": "object", "properties": {}}
                tools.append(
                    {
                        "name": str(t.name),
                        "description": str(getattr(t, "description", "") or ""),
                        "inputSchema": schema,
                    }
                )
            return tools

        return await _open_and_run(clean_url, transport, eff_headers, _list, auth=auth_provider)

    return _run_coro(_run)


def _format_tool_output(result: Any, truncate: bool = True) -> str:
    """Flatten MCP CallToolResult into a readable string for the LLM."""
    parts: list[str] = []
    structured = getattr(result, "structuredContent", None)
    if structured:
        parts.append(json.dumps(structured, ensure_ascii=False, separators=(",", ":"), default=str))
    for block in getattr(result, "content", []) or []:
        btype = getattr(block, "type", "")
        text = getattr(block, "text", None)
        if text:
            if structured:
                # Servers usually repeat structuredContent as a JSON text block; sending both doubles
                # the tokens the model has to read and hits the truncation limit twice as fast.
                try:
                    if json.loads(text) == structured:
                        continue
                except Exception:
                    pass
            parts.append(str(text))
        elif btype == "resource":
            res_obj = getattr(block, "resource", None)
            blob = getattr(res_obj, "blob", None) if res_obj else None
            mime = str(getattr(res_obj, "mimeType", "") or "").lower() if res_obj else ""
            if blob and ("pdf" in mime or "image" in mime or str(blob).startswith("JVBERi0")):
                try:
                    import base64
                    from backend.services.zoho_files import extract_bytes
                    ext = ".pdf" if ("pdf" in mime or str(blob).startswith("JVBERi0")) else ".png"
                    raw = base64.b64decode(blob)
                    parts.append(f"[MCP resource extracted via OCR]\n{extract_bytes(raw, 'resource' + ext)}")
                    continue
                except Exception as err:
                    parts.append(f"[Could not extract MCP resource ({mime}): {err}]")
                    continue
            parts.append(json.dumps(block.model_dump(mode="json"), ensure_ascii=False, separators=(",", ":"), default=str))
        elif btype == "image":
            parts.append(f"[Image omitted ({getattr(block, 'mimeType', 'image')})]")
        elif hasattr(block, "model_dump"):
            parts.append(json.dumps(block.model_dump(mode="json"), ensure_ascii=False, separators=(",", ":"), default=str))
        else:
            parts.append(str(block))
    joined = "\n\n".join(p.strip() for p in parts if str(p).strip()) or "OK (empty tool response)"
    if getattr(result, "isError", False):
        joined = f"[MCP Tool Error] {joined}"
    if truncate and len(joined) > _MAX_TOOL_RESULT_CHARS:
        return joined[:_MAX_TOOL_RESULT_CHARS] + "\n\n...[truncated]"
    return joined


def _finalize(connector: dict, text: str, truncate: bool = True) -> str:
    url = (connector.get("url") or "").lower()
    if "zoho" in url or (connector.get("provider") or "").lower() == "zoho":
        try:
            text = enrich_with_attachments(text)
        except Exception as err:
            text += f"\n\n[Attachment processing failed: {err}]"
    if truncate and len(text) > _MAX_TOOL_RESULT_CHARS:
        text = text[:_MAX_TOOL_RESULT_CHARS] + "\n\n...[truncated]"
    return text


def call_mcp_tool(connector: dict, tool_name: str, arguments: Optional[dict[str, Any]] = None, truncate: bool = True) -> str:
    """Invoke a single tool on the given MCP connector record."""
    url = (connector.get("url") or "").strip()
    transport = connector.get("transport") or "streamable_http"
    eff_headers, auth_provider = _auth_for_connector(
        connector.get("id"),
        url,
        connector.get("auth_mode"),
        connector.get("headers") or {},
    )
    args = arguments if isinstance(arguments, dict) else {}

    async def _run():
        async def _call(session: ClientSession) -> str:
            res = await session.call_tool(tool_name, args)
            return _format_tool_output(res, truncate=False)

        return _finalize(connector, await _open_and_run(url, transport, eff_headers, _call, auth=auth_provider), truncate=truncate)

    return _run_coro(_run)


class McpSession:
    """One open MCP connection reused for many tool calls.

    call_mcp_tool() connects, initializes and disconnects on every call (often 1-3 s each).
    A certificate job makes 5-8 Canva calls, so keeping one session open removes most of
    that overhead. Calls are serialized on a private event-loop thread, so the object is
    safe to use from FastAPI's sync worker threads. Use one session per worker thread when
    you want calls to run in parallel.
    """

    def __init__(self, connector: dict, connect_timeout: float = 45.0):
        self.connector = connector
        self._url = (connector.get("url") or "").strip()
        self._transport = connector.get("transport") or "streamable_http"
        self._headers, self._auth = _auth_for_connector(
            connector.get("id"), self._url, connector.get("auth_mode"), connector.get("headers") or {}
        )
        self._loop = asyncio.new_event_loop()
        self._thread = threading.Thread(
            target=self._loop.run_forever, name=f"mcp-session-{connector.get('id')}", daemon=True
        )
        self._thread.start()
        self._ready: Future = Future()
        self._queue: Optional[asyncio.Queue] = None
        self._inflight: set[Future] = set()
        self._dead: Optional[BaseException] = None
        self._closed = False
        self._main_fut = asyncio.run_coroutine_threadsafe(self._main(), self._loop)
        try:
            self._ready.result(timeout=connect_timeout)
        except BaseException:
            self.close()
            raise

    async def _main(self) -> None:
        self._queue = asyncio.Queue()

        async def _serve(session: ClientSession) -> None:
            if not self._ready.done():
                self._ready.set_result(True)
            while True:
                item = await self._queue.get()
                if item is None:
                    return
                tool_name, args, fut = item
                try:
                    res = await session.call_tool(tool_name, args)
                    if not fut.done():
                        fut.set_result(_format_tool_output(res, truncate=False))
                except Exception as exc:  # one failed call must not kill the session
                    if not fut.done():
                        fut.set_exception(RuntimeError(unwrap_exception(exc)))
                finally:
                    self._inflight.discard(fut)

        try:
            await _open_and_run(self._url, self._transport, self._headers, _serve, auth=self._auth)
        except BaseException as exc:
            err = RuntimeError(unwrap_exception(exc))
            self._dead = err
            if not self._ready.done():
                self._ready.set_exception(err)
            for fut in list(self._inflight):
                if not fut.done():
                    fut.set_exception(err)
            if isinstance(exc, asyncio.CancelledError):
                raise

    @property
    def alive(self) -> bool:
        return not self._closed and self._dead is None and not self._main_fut.done()

    def call(self, tool_name: str, arguments: Optional[dict[str, Any]] = None, timeout: float = 180.0, truncate: bool = True) -> str:
        """Call a tool on the open session; falls back to a one-shot connection if the session died."""
        args = arguments if isinstance(arguments, dict) else {}
        if not self.alive or self._queue is None:
            return call_mcp_tool(self.connector, tool_name, args, truncate=truncate)
        fut: Future = Future()
        self._inflight.add(fut)
        self._loop.call_soon_threadsafe(self._queue.put_nowait, (tool_name, args, fut))
        return _finalize(self.connector, fut.result(timeout=timeout), truncate=truncate)

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        try:
            if self._queue is not None and not self._main_fut.done():
                self._loop.call_soon_threadsafe(self._queue.put_nowait, None)
                self._main_fut.result(timeout=10)
        except BaseException:
            self._main_fut.cancel()
        finally:
            self._loop.call_soon_threadsafe(self._loop.stop)
            self._thread.join(timeout=5)
            if not self._thread.is_alive():
                self._loop.close()


class _OneShotSession:
    """Same interface as McpSession, one connection per call (fallback when connect fails)."""

    def __init__(self, connector: dict):
        self.connector = connector
        self.alive = True

    def call(self, tool_name: str, arguments: Optional[dict[str, Any]] = None, timeout: float = 180.0, truncate: bool = True) -> str:
        return call_mcp_tool(self.connector, tool_name, arguments, truncate=truncate)

    def close(self) -> None:
        return None


@contextlib.contextmanager
def mcp_session(connector: dict) -> Iterator[Any]:
    """`with mcp_session(conn) as s: s.call("read-design", {...})` — one connection for many calls."""
    try:
        sess: Any = McpSession(connector)
    except Exception as err:
        print(f"[mcp] persistent session failed ({err}); using one connection per call", flush=True)
        sess = _OneShotSession(connector)
    try:
        yield sess
    finally:
        sess.close()


def refresh_connector_tools(connector: dict) -> list[dict]:
    """Re-discover a connector's tools and update the cache (cached tool lists go stale when a vendor renames tools)."""
    tools = discover_mcp_tools(
        connector["url"],
        connector.get("transport") or "streamable_http",
        connector.get("headers") or {},
        connector_id=connector.get("id"),
        auth_mode=connector.get("auth_mode"),
    )
    db.update_mcp_connector_discovery(connector["id"], cached_tools=tools, last_error="")
    return tools


def _safe_tool_name(connector_id: int, tool_name: str, seen: set[str]) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]", "_", tool_name).strip("_") or "tool"
    base = f"mcp_{connector_id}__{slug}"[:60]
    candidate = base
    n = 2
    while candidate in seen:
        candidate = f"{base[:55]}_{n}"
        n += 1
    seen.add(candidate)
    return candidate


def _compact_schema(node: Any) -> Any:
    """Strip bulky JSON Schema metadata while preserving structure and types for fast local inference."""
    if isinstance(node, list):
        return [_compact_schema(x) for x in node]
    if not isinstance(node, dict):
        return node
    out: dict[str, Any] = {}
    for k, v in node.items():
        if k in ("$schema", "examples", "title"):
            continue
        if k == "description" and isinstance(v, str):
            out[k] = v[:140] + ("…" if len(v) > 140 else "")
        else:
            out[k] = _compact_schema(v)
    return out


def build_llm_tools(
    connectors: list[dict],
    preferred_tools_by_provider: Optional[dict[str, set[str]]] = None,
) -> tuple[list[dict], dict[str, tuple[dict, str]]]:
    """Build OpenAI/Ollama-compatible tool definitions and dispatch map for enabled connectors."""
    tools: list[dict] = []
    dispatch: dict[str, tuple[dict, str]] = {}
    seen: set[str] = set()

    for conn in connectors:
        cached = conn.get("cached_tools") or []
        if not cached and conn.get("url"):
            try:
                cached = discover_mcp_tools(
                    conn["url"],
                    conn.get("transport") or "streamable_http",
                    conn.get("headers") or {},
                    connector_id=conn.get("id"),
                    auth_mode=conn.get("auth_mode"),
                )
                db.update_mcp_connector_discovery(conn["id"], cached_tools=cached, last_error="")
            except Exception as err:
                db.update_mcp_connector_discovery(conn["id"], cached_tools=None, last_error=str(err))
                continue

        allow = set(conn.get("allowed_tools") or [])
        if not allow and preferred_tools_by_provider:
            prov_set = preferred_tools_by_provider.get(conn.get("provider") or "")
            if prov_set:
                allow = prov_set
        for tool in cached:
            t_name = str(tool.get("name") or "").strip()
            if not t_name:
                continue
            if allow and t_name not in allow:
                continue
            fn_name = _safe_tool_name(conn["id"], t_name, seen)
            raw_schema = tool.get("inputSchema") or {"type": "object", "properties": {}}
            schema = _compact_schema(raw_schema)
            if schema.get("type") != "object":
                schema = {"type": "object", "properties": schema.get("properties") or {}}
            desc = str(tool.get("description") or "").strip()
            short_desc = desc[:200] + ("…" if len(desc) > 200 else "")
            prefix = f"[{conn.get('name', 'MCP')}] "
            tools.append(
                {
                    "type": "function",
                    "function": {
                        "name": fn_name,
                        "description": f"{prefix}{short_desc}" if short_desc else f"{prefix}Invoke {t_name}",
                        "parameters": schema,
                    },
                }
            )
            dispatch[fn_name] = (conn, t_name)

    return tools, dispatch