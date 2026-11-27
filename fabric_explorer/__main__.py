"""python run.py [workspace address or ID] [options]

    python run.py                                   the start page in the app's own window (or the
                                                    workspace in config.py)
    python run.py "https://app.powerbi.com/groups/<id>/list?experience=fabric-developer"
    python run.py --config ..\\pims-explorer\\pims_explorer\\config.py
    python run.py --demo                            a built-in demo workspace, no sign-in
    python run.py --browser                         in a normal browser tab instead of its own window
    python run.py --shortcut                        put Fabric Explorer on the desktop and in the Start menu
    python run.py --scan nb_20_bronze_to_silver_tags   print one item's reads and writes, then exit
    python run.py --sign-out                        forget the remembered sign-in
"""
from __future__ import annotations

import argparse
import errno
import importlib.util
import sys
import traceback
import webbrowser
from pathlib import Path

from . import __version__
from .links import parse_link

PLACEHOLDER = "00000000-0000-0000-0000-000000000000"


def load_settings(path: str | None = None) -> dict:
    """config.py settings; with path, the REST block (and other known settings) from another config.py."""
    from . import config as cfg
    settings = {k: getattr(cfg, k) for k in dir(cfg) if k.isupper()}
    settings["REST"] = dict(cfg.REST)
    if not path:
        return settings
    p = Path(path).expanduser()
    if p.is_dir():
        p = next((c for c in (p / "config.py", p / "pims_explorer" / "config.py") if c.is_file()), p / "config.py")
    if not p.is_file():
        raise SystemExit(f"No config file at {p}")
    spec = importlib.util.spec_from_file_location("_fabric_explorer_external_config", p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    rest = getattr(mod, "REST", None)
    if isinstance(rest, dict):
        for k in ("workspace_id", "tenant_id", "client_id"):
            if rest.get(k):
                settings["REST"][k] = rest[k]
    for k in ("LOGIN_HINT", "PORTAL_URL", "SCAN_CONCURRENCY", "OPEN_GROUPS", "HOST", "PORT"):
        if hasattr(mod, k):
            settings[k] = getattr(mod, k)
    return settings


def _workspace_ref(text: str):
    """(LinkRef or None, problem): None when nothing usable is configured."""
    text = str(text or "").strip()
    if not text or set(text) <= set("0-"):
        return None, ""
    ref = parse_link(text)
    if not ref.ok:
        return None, ref.error
    if ref.workspace_id == PLACEHOLDER:
        return None, ""
    return ref, ""


def _cli_scan(session, ws_id: str, what: str) -> int:
    data = session.open_workspace(ws_id)
    items = data["items"]
    want = what.strip().lower()
    hits = [i for i in items if i["id"] == want] or [i for i in items if i["name"].lower() == want] or \
        [i for i in items if want in i["name"].lower()]
    if not hits:
        print(f"No item matching {what!r} in {data['workspace']['name']}.")
        return 1
    it = hits[0]
    res = session.scan(ws_id, it["id"])
    nodes = {n["id"]: n for n in res["nodes"]}

    def name(i):
        n = nodes.get(i, {})
        return n.get("fullName") or n.get("label") or i

    print(f"{it['name']} ({it['type']})")
    print(f"  {res.get('summary') or ''}")
    if res.get("error"):
        print(f"  Couldn't read it: {res['error']}")
        if res.get("hint"):
            print(f"  {res['hint']}")
    for e in res["edges"]:
        ev = e["evidence"][0] if e["evidence"] else {}
        print(f"  {e['kind']:<17} {name(e['source'])}  ->  {name(e['target'])}   [{ev.get('where', '')}]")
    for u in res["unresolved"]:
        print(f"  not resolved      {u.get('shown')}   [{u.get('where')}]  {u.get('code', '')}")
    print(f"  {it['url']}")
    return 0


def main(argv=None) -> int:
    """Started with pythonw (Fabric Explorer.pyw, the shortcut) there's no console: messages go to a
    log file, and what stops the start is shown in a message box."""
    if sys.stdout is not None and sys.stderr is not None:
        return _main(argv, windowless=False)
    from .desktop import log_to_file, message_box
    log = log_to_file()
    try:
        return _main(argv, windowless=True)
    except Exception as e:  # noqa: BLE001 - the only place left to show it
        traceback.print_exc()
        message_box(f"Fabric Explorer stopped because of an error:\n\n{type(e).__name__}: {e}\n\nDetails: {log}")
        return 1


def _main(argv, windowless: bool) -> int:
    try:
        sys.stdout.reconfigure(errors="replace")
    except (AttributeError, ValueError):
        pass

    def fail(message: str, code: int = 1) -> int:
        print(message)
        if windowless:
            from .desktop import message_box
            message_box(message)
        return code

    ap = argparse.ArgumentParser(prog="python run.py", description="Map a Fabric workspace's lakehouses, notebooks "
                                 "and other items as a graph you can explore. Version " + __version__)
    ap.add_argument("workspace", nargs="?", help="the workspace address from your browser, or the workspace ID "
                    "(default: REST['workspace_id'] in config.py)")
    ap.add_argument("--config", metavar="FILE", help="read the REST block from another config.py, e.g. pims-explorer's")
    ap.add_argument("--demo", action="store_true", help="explore a built-in demo workspace, without signing in")
    ap.add_argument("--port", type=int, help="port for the local page (default from config.py)")
    ap.add_argument("--browser", action="store_true", help="open the page in a normal browser tab instead of the "
                    "app's own window (it then keeps running until Ctrl+C)")
    ap.add_argument("--no-browser", action="store_true", help="don't open the page automatically")
    ap.add_argument("--projects", metavar="FOLDER", help="where saved projects are kept (default: PROJECTS_DIR in "
                    "config.py, else the projects folder next to run.py)")
    ap.add_argument("--shortcut", action="store_true", help="put Fabric Explorer on the desktop and in the Start "
                    "menu (no console window, its own icon), then exit")
    ap.add_argument("--scan", metavar="ITEM", help="print what one item (name or ID) reads, writes and runs, then exit")
    ap.add_argument("--sign-out", action="store_true", help="forget the remembered sign-in, then exit")
    args = ap.parse_args(argv)

    if args.shortcut:
        from .desktop import make_shortcuts, message_box
        try:
            made = make_shortcuts()
        except Exception as e:  # noqa: BLE001 - PowerShell or COM refused; say why
            return fail(f"The shortcuts couldn't be made: {e}")
        done = ("Fabric Explorer is now on the desktop and in the Start menu:\n  " + "\n  ".join(made) +
                "\nIt opens in its own window, without a console; closing the window stops it.")
        print(done)
        if windowless:
            message_box(done, error=False)
        return 0

    if args.sign_out:
        from .auth import sign_out
        print("Signed out. The next start opens the Microsoft sign-in page." if sign_out()
              else "There was no remembered sign-in.")
        return 0

    try:
        settings = load_settings(args.config)
    except SystemExit as e:
        return fail(str(e.code))
    rest = settings["REST"]
    ref, problem = _workspace_ref(args.workspace or rest.get("workspace_id") or "")
    if problem:
        if args.workspace:
            return fail(problem, 2)
        print(f"config.py: {problem}\nYou can pick the workspace in the app instead.\n")
    tenant = rest.get("tenant_id") or (ref.tenant_id if ref else None)
    # the app's own window, unless asked for a browser tab (or nothing); it opens straight away and the
    # sign-in waits until something is read from Fabric (saved projects open without it)
    desktop = not (args.browser or args.no_browser or args.scan)

    from .session import Session
    common = dict(portal=settings.get("PORTAL_URL", "https://app.fabric.microsoft.com"), tenant_id=tenant,
                  concurrency=int(settings.get("SCAN_CONCURRENCY", 4) or 4),
                  open_groups=settings.get("OPEN_GROUPS", ["Lakehouse", "Notebook"]),
                  start_item=ref.item_id if ref else "")
    if args.demo:
        from .demo import WS, demo_client
        session = Session(demo_client(), default_workspace=(ref.workspace_id if ref else WS), demo=True,
                          account="Demo workspace (no sign-in)", **common)
    else:
        try:
            from .auth import FABRIC_SCOPE, SignIn
            from .fabric_api import FabricClient
            signin = SignIn(tenant, rest.get("client_id"), settings.get("LOGIN_HINT"))
            client = FabricClient(signin)
        except ImportError as e:
            return fail(f"A package Fabric Explorer needs isn't installed ({e.name or e}). Install them once with:\n\n"
                        "    pip install -r requirements.txt")
        if desktop:
            print(f"Using the remembered sign-in ({signin.account()})." if signin.account() else
                  "The Microsoft sign-in page opens in your browser when something is first read from Fabric.")
        else:
            print("Signing in with your Microsoft account. If you aren't signed in yet, a browser window opens.")
            try:
                signin.token(FABRIC_SCOPE)
            except KeyboardInterrupt:
                print("Sign-in cancelled.")
                return 1
            except Exception as e:  # noqa: BLE001 - show the reason plainly and stop
                return fail(f"Sign-in didn't complete: {e}")
            print(f"Signed in as {signin.account() or 'your Microsoft account'}.")
        session = Session(client, default_workspace=ref.workspace_id if ref else "",
                          account=signin.account(), **common)
    if session.default_workspace == "me":
        try:
            res = session.resolve_link("https://app.powerbi.com/groups/me/list")
        except Exception as e:  # noqa: BLE001 - open the start page instead
            res = {"error": str(e)}
        if res.get("error"):
            print(res["error"])
        session.default_workspace = res.get("workspaceId", "")

    if args.scan:
        if not session.default_workspace:
            print("Give the workspace too: python run.py <workspace address> --scan <item>")
            return 2
        return _cli_scan(session, session.default_workspace, args.scan)

    from .projects import ProjectStore, default_dir
    from .server import make_server
    projects = ProjectStore(args.projects or settings.get("PROJECTS_DIR") or default_dir())
    host = settings.get("HOST", "127.0.0.1")
    port = args.port if args.port is not None else int(settings.get("PORT", 0) or 0)
    try:
        try:
            server = make_server(session, host, port, projects=projects, desktop=desktop)
        except OSError as e:
            if port and e.errno in (errno.EADDRINUSE, getattr(errno, "WSAEADDRINUSE", -1), 10048, 10013):
                server = make_server(session, host, 0, projects=projects, desktop=desktop)
            else:
                raise
    except OSError as e:
        return fail(f"Fabric Explorer couldn't start its local page on {host}: {e}")
    if desktop:
        return _run_window(server)
    print(f"\nFabric Explorer is running at\n  {server.url}\n\nKeep this window open while you explore. "
          "Press Ctrl+C to stop.")
    if not args.no_browser:
        webbrowser.open(server.url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()
    return 0


def _run_window(server) -> int:
    """The app in its own window, until the window is closed (or Ctrl+C in the console)."""
    from .desktop import open_app_window, run_until_closed
    from .server import serve_in_thread
    serve_in_thread(server)
    print(f"\nFabric Explorer is open in its own window ({server.url}).\n"
          "Closing the window stops it; so does Ctrl+C here.")
    try:
        why = run_until_closed(server.pages, open_app_window(server.url), server.url)
        print(f"Stopped: {why}.")
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
