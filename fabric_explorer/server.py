"""The local web server behind the explorer page.

It listens on 127.0.0.1 only. Every /api call must carry the random session key that is put in
the page address when the app opens it (after the #, so it never leaves the browser), and the
Host header must be this server, so other web pages can't use it.

    GET  /api/hello                        version, account, start workspace, desktop mode, projects folder
    GET  /api/workspaces                   workspaces you can open
    GET  /api/link?text=...                a pasted ID or address -> workspace (+ item)
    GET  /api/workspace?id=...&refresh=1   the high-level map of a workspace
    POST /api/scan {workspaceId, itemId, refresh}   one item's content (cached)
    POST /api/unload {workspaceId, itemIds}         forget what was read for those items
    POST /api/columns {workspaceId, lakehouseId, schema, table, refresh}   a table's column names
    GET  /api/log?since=n                  recent Fabric / Power BI / OneLake requests
    GET  /api/column-lineage/catalog       the definition categories (letters) for the legend
    POST /api/column-lineage/notebook {workspaceId, notebookId, scope, refresh}
                                           what one notebook does to each column (scope direct | full)
    POST /api/column-lineage/datasets {workspaceId, focus, scope, direction, allColumns, refresh}
                                           the columns that change between datasets
    POST /api/column-lineage/export {workspaceId, refresh}
                                           every column path read, as rows and OpenLineage facets
    GET  /api/projects                     the saved projects (projects.py) and their folder
    POST /api/projects/save {name, workspaceId, view, replace, current}   save the workspace as a project
    POST /api/projects/open {id}           put a saved project back in memory: its workspace id and view
    POST /api/projects/folder              show the projects folder in Explorer
    POST /api/open {url}                   open a link in your normal browser (from the app's own window)
    POST /api/bye                          the page is closing

Each page sends an id of its own (X-Page) with every call and says bye when it closes, so the
app's own window (desktop.py) knows when it has been closed.
"""
from __future__ import annotations

import hmac
import json
import mimetypes
import secrets
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Optional
from urllib.parse import parse_qs, urlparse

from .fabric_api import ApiError
from .projects import folder_name
from .scanners import explain

WEB = Path(__file__).parent / "web"
# Content types are fixed here rather than taken from the system: on Windows the registry can map .js
# to text/plain, and browsers won't run a script served like that (or any ES module).
CONTENT_TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
                 ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
                 ".svg": "image/svg+xml; charset=utf-8"}


def _static_files() -> dict:
    """The page's files: index.html, and everything under web/ by its path below /static/."""
    files = {"/": "index.html", "/index.html": "index.html", "/favicon.svg": "favicon.svg"}
    for path in WEB.rglob("*"):
        if path.is_file() and path.suffix in CONTENT_TYPES and "tests" not in path.parts:
            files["/static/" + path.relative_to(WEB).as_posix()] = path.relative_to(WEB).as_posix()
    return files


STATIC = _static_files()
CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
       "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
SAVE_LIMIT = 64_000_000          # a project's map (the view) comes with Save


class Pages:
    """The explorer pages that are open: each sends its own id with every call and says bye when it
    closes (a reload is a new page)."""

    def __init__(self, clock=time.monotonic):
        self._clock = clock
        self._lock = threading.Lock()
        self._open: set = set()
        self._gone: set = set()
        self._empty_since: Optional[float] = None

    def seen(self, page: str) -> None:
        with self._lock:
            if page and page not in self._gone:        # not a late call from a page that has closed
                self._open.add(page)
                self._empty_since = None

    def gone(self, page: str) -> None:
        with self._lock:
            if not page:
                return
            self._gone.add(page)
            self._open.discard(page)
            if not self._open and self._empty_since is None:
                self._empty_since = self._clock()

    @property
    def ever(self) -> bool:
        """Whether a page has been open at all."""
        with self._lock:
            return bool(self._open or self._gone)

    def closed_for(self) -> float:
        """Seconds since the last open page closed; 0 while one is open."""
        with self._lock:
            return 0.0 if self._open or self._empty_since is None else self._clock() - self._empty_since


class ExplorerServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def __init__(self, address, session, projects=None, desktop: bool = False):
        super().__init__(address, Handler)
        self.session = session
        self.projects = projects            # a ProjectStore, or None: no saving
        self.desktop = desktop              # the page is in the app's own window
        self.pages = Pages()
        self.key = secrets.token_urlsafe(24)
        host, port = self.server_address[:2]
        self.allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}", f"[::1]:{port}"}

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server_address[1]}/#k={self.key}"


class Handler(BaseHTTPRequestHandler):
    server_version = "FabricExplorer"
    sys_version = ""

    def log_message(self, fmt, *args):            # keep the console quiet
        pass

    # ------------------------------------------------------------------ helpers
    def _send(self, status: int, body: bytes, ctype: str, extra=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, obj):
        self._send(status, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def _host_ok(self) -> bool:
        return (self.headers.get("Host") or "") in self.server.allowed_hosts

    def _key_ok(self) -> bool:
        return hmac.compare_digest(self.headers.get("X-Session") or "", self.server.key)

    def _page(self) -> str:
        return (self.headers.get("X-Page") or "")[:80]

    def _body(self, limit: int = 1_000_000) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        if n <= 0 or n > limit:
            return {}
        try:
            data = json.loads(self.rfile.read(n).decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except ValueError:
            return {}

    def _guard(self) -> bool:
        if not self._host_ok():
            self._json(403, {"error": "Requests must come from the explorer page itself."})
            return False
        return True

    def _api(self, fn):
        if not self._key_ok():
            self._json(401, {"error": "This page belongs to an earlier run of Fabric Explorer.",
                             "hint": "Open the address the app printed when it started."})
            return
        self.server.pages.seen(self._page())
        try:
            self._json(200, fn())
        except ApiError as e:
            self._json(502, {"error": e.message or str(e), "status": e.status, "code": e.code, "hint": explain(e)})
        except ValueError as e:
            self._json(400, {"error": str(e)})
        except Exception as e:  # noqa: BLE001
            self._json(500, {"error": f"{type(e).__name__}: {e}", "hint": explain(e)})

    # ------------------------------------------------------------------ projects and the window
    def _store(self):
        if self.server.projects is None:
            raise ValueError("Saving projects isn't available in this run.")
        return self.server.projects

    def _save_project(self, body: dict) -> dict:
        store, s = self._store(), self.server.session
        name = folder_name(body.get("name"))
        old = store.find(name)
        if old and not body.get("replace") and old["id"].lower() != str(body.get("current") or "").lower():
            return {"exists": True, "project": old}
        cache = s.export_workspace(str(body.get("workspaceId") or ""))
        info, scans = cache["workspace"]["info"], cache["scans"]
        meta = {"workspace": {"id": str(info.get("id") or "").lower(), "name": str(info.get("displayName") or ""),
                              "type": str(info.get("type") or "")},
                "account": s.hello().get("account") or "", "demo": bool(s.demo),
                "counts": {"items": len(cache["workspace"]["items"]), "scanned": len(scans),
                           "read": sum(1 for sc in scans if sc.get("status") == "ok"), "columns": len(cache["columns"])}}
        view = body.get("view") if isinstance(body.get("view"), dict) else {}
        try:
            return {"project": store.save(name, meta, cache, view)}
        except OSError as e:
            raise ValueError(f"The project couldn't be saved in {store.root}: {e.strerror or e}") from None

    def _open_project(self, body: dict) -> dict:
        store, s = self._store(), self.server.session
        try:
            meta, cache, view = store.load(str(body.get("id") or ""))
        except OSError as e:
            raise ValueError(f"The project couldn't be read: {e.strerror or e}") from None
        if meta["demo"] != bool(s.demo):
            raise ValueError("This project was saved from the demo workspace: start Fabric Explorer with --demo to "
                             "open it." if meta["demo"] else "This project is a real workspace's: start Fabric "
                             "Explorer without --demo to open it.")
        return {"project": meta, "workspaceId": s.import_workspace(cache), "view": view}

    def _open_url(self, body: dict) -> dict:
        url = str(body.get("url") or "").strip()
        p = urlparse(url)
        if p.scheme not in ("http", "https") or not p.netloc or any(c.isspace() or ord(c) < 32 for c in url):
            raise ValueError("Only web addresses can be opened.")
        webbrowser.open(url)
        return {"opened": True}

    def _show_folder(self) -> dict:
        from .desktop import show_folder
        store = self._store()
        try:
            show_folder(store.root)
        except OSError as e:
            raise ValueError(f"The projects folder couldn't be opened: {e.strerror or e}") from None
        return {"dir": str(store.root)}

    # ------------------------------------------------------------------ routes
    def do_GET(self):
        if not self._guard():
            return
        url = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        s = self.server.session
        if url.path in STATIC:
            name = STATIC[url.path]
            path = WEB / name
            if not path.is_file():
                self._json(404, {"error": "not found"})
                return
            ctype = CONTENT_TYPES.get(path.suffix) or mimetypes.guess_type(name)[0] or "application/octet-stream"
            self._send(200, path.read_bytes(), ctype, {"Content-Security-Policy": CSP} if name.endswith(".html")
                       else None)
        elif url.path == "/api/hello":
            self._api(lambda: {**s.hello(), "desktop": self.server.desktop,
                               "projectsDir": str(self.server.projects.root) if self.server.projects else ""})
        elif url.path == "/api/projects":
            self._api(lambda: {"dir": str(self._store().root), "projects": self._store().list()})
        elif url.path == "/api/workspaces":
            self._api(lambda: {"value": s.workspaces(refresh=q.get("refresh") == "1")})
        elif url.path == "/api/link":
            self._api(lambda: s.resolve_link(q.get("text", "")))
        elif url.path == "/api/workspace":
            def load():
                ws = q.get("id", "")
                if not ws:
                    raise ValueError("Missing workspace id.")
                return s.open_workspace(ws, refresh=q.get("refresh") == "1")
            self._api(load)
        elif url.path == "/api/column-lineage/catalog":
            self._api(s.column_lineage.catalog)
        elif url.path == "/api/log":
            def log():
                entries, last = s.client.log.since(int(q.get("since") or 0))
                return {"entries": entries, "last": last}
            self._api(log)
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if not self._guard():
            return
        url = urlparse(self.path)
        if url.path == "/api/scan":
            body = self._body()
            s = self.server.session
            self._api(lambda: s.scan(str(body.get("workspaceId") or ""), str(body.get("itemId") or ""),
                                     refresh=bool(body.get("refresh"))))
        elif url.path == "/api/unload":
            body = self._body()
            s = self.server.session
            ids = body.get("itemIds") if isinstance(body.get("itemIds"), list) else []
            self._api(lambda: {"unloaded": s.unload(str(body.get("workspaceId") or ""), [str(i) for i in ids])})
        elif url.path == "/api/columns":
            body = self._body()
            s = self.server.session
            self._api(lambda: s.columns(str(body.get("workspaceId") or ""), str(body.get("lakehouseId") or ""),
                                        str(body.get("schema") or ""), str(body.get("table") or ""),
                                        refresh=bool(body.get("refresh"))))
        elif url.path == "/api/column-lineage/notebook":
            body = self._body()
            s = self.server.session
            self._api(lambda: s.column_lineage.notebook(
                str(body.get("workspaceId") or ""), str(body.get("notebookId") or ""),
                scope="full" if body.get("scope") == "full" else "direct", refresh=bool(body.get("refresh"))))
        elif url.path == "/api/column-lineage/export":
            body = self._body()
            s = self.server.session
            self._api(lambda: s.column_lineage.export(str(body.get("workspaceId") or ""),
                                                      refresh=bool(body.get("refresh"))))
        elif url.path == "/api/column-lineage/datasets":
            body = self._body()
            s = self.server.session
            self._api(lambda: s.column_lineage.datasets(
                str(body.get("workspaceId") or ""), focus=str(body.get("focus") or ""),
                scope="direct" if body.get("scope") == "direct" else "full",
                direction=body.get("direction") if body.get("direction") in ("in", "out") else "both",
                all_columns=bool(body.get("allColumns")), refresh=bool(body.get("refresh"))))
        elif url.path == "/api/projects/save":
            body = self._body(SAVE_LIMIT)
            self._api(lambda: self._save_project(body))
        elif url.path == "/api/projects/open":
            body = self._body()
            self._api(lambda: self._open_project(body))
        elif url.path == "/api/projects/folder":
            self._api(self._show_folder)
        elif url.path == "/api/open":
            body = self._body()
            self._api(lambda: self._open_url(body))
        elif url.path == "/api/bye":
            if not self._key_ok():
                self._json(401, {"error": "This page belongs to an earlier run of Fabric Explorer."})
                return
            self.server.pages.gone(self._page())
            self._json(200, {"bye": True})
        else:
            self._json(404, {"error": "not found"})


def make_server(session, host: str = "127.0.0.1", port: int = 0, projects=None, desktop: bool = False) -> ExplorerServer:
    return ExplorerServer((host, port), session, projects=projects, desktop=desktop)


def serve_in_thread(server: ExplorerServer) -> threading.Thread:
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    return t
