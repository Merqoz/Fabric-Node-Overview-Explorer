"""Saved projects: what was read from a workspace, kept on disk for the next start.

A project is a folder in the projects folder (PROJECTS_DIR in config.py; by default the
"projects" folder next to run.py). The folder's name is the project's name:

    projects/
      PIMS dev/
        project.json   what it is: the workspace, when it was saved, how much had been read
        cache.json     everything read from Fabric: the workspace's items and folders, every
                       item that was read (and what it does to columns, its column lineage),
                       the column names of tables
        view.json      the map as it was left: what was on it, the arrangement, the selection

Opening a project puts its cache back in memory, so nothing in it is read from Fabric again;
only what you read after that is fetched (and the next Save adds it). Copy a project's folder
to share it or to keep a snapshot; delete the folder to remove it.
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import time
from pathlib import Path
from typing import Optional

FORMAT = "fabric-explorer-project"
VERSION = 1
_BAD = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')
_RESERVED = {"CON", "PRN", "AUX", "NUL"} | {f"{p}{i}" for p in ("COM", "LPT") for i in range(1, 10)}


def default_dir() -> Path:
    """The projects folder next to run.py (in your home folder when installed as a package)."""
    app = Path(__file__).resolve().parent.parent
    return app / "projects" if (app / "run.py").is_file() else Path.home() / "Fabric Explorer projects"


def folder_name(name) -> str:
    """A project name as it can be a folder name on Windows (the name shown in the app)."""
    s = re.sub(r"\s+", " ", _BAD.sub("-", str(name or ""))).strip(" .")
    s = s[:80].rstrip(" .")
    if not s:
        raise ValueError("Give the project a name.")
    if s.split(".")[0].strip().upper() in _RESERVED:
        s += "_"
    return s


def _now() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _write_json(path: Path, obj, compact: bool = False) -> None:
    """The whole file or nothing: written next to it first, then swapped in."""
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":")) if compact else \
        json.dumps(obj, ensure_ascii=False, indent=2)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    for attempt in range(20):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:          # OneDrive or a virus scanner can hold the old file for a moment
            if attempt == 19:
                tmp.unlink(missing_ok=True)
                raise
            time.sleep(0.15)


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))     # also when an editor added a byte-order mark


def summary(project_id: str, meta: dict) -> dict:
    """What the app shows about a project."""
    ws = meta.get("workspace") if isinstance(meta.get("workspace"), dict) else {}
    counts = meta.get("counts") if isinstance(meta.get("counts"), dict) else {}
    return {"id": project_id, "name": project_id,
            "workspace": {"id": str(ws.get("id") or "").lower(), "name": str(ws.get("name") or "")},
            "savedAt": str(meta.get("savedAt") or ""), "createdAt": str(meta.get("createdAt") or ""),
            "counts": counts, "demo": bool(meta.get("demo")), "account": str(meta.get("account") or "")}


class ProjectStore:
    def __init__(self, root):
        self.root = Path(root).expanduser()

    def _folder(self, name: str) -> Optional[Path]:
        """The folder of that name (Windows folder names don't care about upper and lower case)."""
        try:
            return next((d for d in self.root.iterdir() if d.is_dir() and d.name.lower() == name.lower()), None)
        except OSError:
            return None

    def _meta(self, folder: Path) -> Optional[dict]:
        try:
            meta = _read_json(folder / "project.json")
        except (OSError, ValueError):
            return None
        return meta if isinstance(meta, dict) and meta.get("format") == FORMAT else None

    def list(self) -> list:
        """The saved projects, the most recently saved first."""
        out = []
        try:
            folders = [d for d in self.root.iterdir() if d.is_dir() and (d / "project.json").is_file()]
        except OSError:
            return out
        for d in folders:
            meta = self._meta(d)
            out.append(summary(d.name, meta) if meta else {**summary(d.name, {}), "broken": True})
        out.sort(key=lambda p: p["savedAt"], reverse=True)
        return out

    def find(self, name) -> Optional[dict]:
        """The project that saving under this name would replace, if there is one."""
        d = self._folder(folder_name(name))
        meta = self._meta(d) if d else None
        return summary(d.name, meta) if meta else None

    def save(self, name, meta: dict, cache: dict, view: dict) -> dict:
        """Save (or replace) a project; what the app shows about it."""
        pid = folder_name(name)
        d = self._folder(pid) or self.root / pid
        d.mkdir(parents=True, exist_ok=True)
        old = self._meta(d) or {}
        now = _now()
        meta = {"format": FORMAT, "version": VERSION, **meta, "savedAt": now,
                "createdAt": old.get("createdAt") or now}
        _write_json(d / "cache.json", {"format": FORMAT + "-cache", "version": VERSION, **cache}, compact=True)
        _write_json(d / "view.json", view if isinstance(view, dict) else {}, compact=True)
        _write_json(d / "project.json", meta)       # last: the project is complete once this is there
        return summary(d.name, meta)

    def load(self, project_id) -> tuple:
        """(what it is, its cache, its view) of a saved project."""
        pid = str(project_id or "")
        d = self.root / pid
        if not pid or pid in (".", "..") or _BAD.search(pid) or not (d / "project.json").is_file():
            raise ValueError(f"There's no project called {pid or '(no name)'} in {self.root}.")
        meta = self._meta(d)
        if meta is None:
            raise ValueError(f"{d / 'project.json'} can't be read; it isn't a Fabric Explorer project.")
        if int(meta.get("version") or 1) > VERSION:
            raise ValueError("This project was saved by a newer version of Fabric Explorer.")
        try:
            cache = _read_json(d / "cache.json")
        except FileNotFoundError:
            raise ValueError(f"The project {pid} has no cache.json, so there's nothing to open.") from None
        except (OSError, ValueError) as e:
            raise ValueError(f"The project's cache.json can't be read ({e}).") from None
        try:
            view = _read_json(d / "view.json")
        except (OSError, ValueError):
            view = {}                       # the map is laid out afresh; what was read is all there
        return summary(d.name, meta), cache, view if isinstance(view, dict) else {}
