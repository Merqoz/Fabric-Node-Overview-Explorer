"""Column programs as JSON, so a saved project (projects.py) keeps the column lineage of what was read.

A program (model.Program for a notebook or pipeline, powerbi.ModelProgram, powerbi.ReportProgram) is
made of a few dataclasses. dump() writes them as tagged JSON, leaving out fields that hold their
default; load() makes them again. A notebook's own functions (Program.helpers, for the notebooks that
%run it) hold its parsed code: they are kept as the code they were read from and parsed again.
"""
from __future__ import annotations

import ast
from dataclasses import MISSING, fields, is_dataclass
from typing import Optional

from .model import Assignment, Dep, Entry, Frame, Op, Program, Sink, TableRef
from .powerbi import ModelField, ModelProgram, ReportProgram, Visual

FORMAT = 1
_CLASSES = {c.__name__: c for c in (TableRef, Dep, Entry, Frame, Op, Assignment, Sink, Program,
                                    ModelField, ModelProgram, Visual, ReportProgram)}
_FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)


def _is_default(f, value) -> bool:
    if f.default is not MISSING:
        return value == f.default
    if f.default_factory is not MISSING:
        return value == f.default_factory()
    return False


def _enc(v):
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    if is_dataclass(v) and not isinstance(v, type) and type(v).__name__ in _CLASSES:
        out = {"$": type(v).__name__}
        for f in fields(v):
            x = getattr(v, f.name)
            if _is_default(f, x):
                continue
            out[f.name] = _dump_helpers(x) if isinstance(v, Program) and f.name == "helpers" else _enc(x)
        return out
    if isinstance(v, frozenset):
        return {"$fs": sorted((_enc(x) for x in v), key=str)}
    if isinstance(v, tuple):
        return {"$t": [_enc(x) for x in v]}
    if isinstance(v, list):
        return [_enc(x) for x in v]
    if isinstance(v, dict):
        return {"$d": [[_enc(k), _enc(x)] for k, x in v.items()]}
    raise TypeError(f"A {type(v).__name__} can't be kept in a project.")


def _dec(v):
    if isinstance(v, list):
        return [_dec(x) for x in v]
    if not isinstance(v, dict):
        return v
    if "$fs" in v:
        return frozenset(_dec(x) for x in v["$fs"])
    if "$t" in v:
        return tuple(_dec(x) for x in v["$t"])
    if "$d" in v:
        return {_dec(k): _dec(x) for k, x in v["$d"]}
    cls = _CLASSES.get(v.get("$"))
    if cls is None:
        raise ValueError(f"Unknown part of a column program: {v.get('$')!r}")
    names = {f.name for f in fields(cls)}
    kw = {k: _load_helpers(x) if cls is Program and k == "helpers" else _dec(x)
          for k, x in v.items() if k in names}
    return cls(**kw)


def _dump_helpers(helpers: dict) -> list:
    """{name: (FunctionDef, cell, code, node ids, %run notebook)} -> the code each was read from."""
    out = []
    for name, h in (helpers or {}).items():
        fn, cell, code, _ids, origin = h[:5]
        out.append({"name": name, "cell": cell, "code": code, "origin": origin,
                    "line": getattr(fn, "lineno", 0), "col": getattr(fn, "col_offset", 0)})
    return out


def _load_helpers(items) -> dict:
    out, trees = {}, {}
    for h in items or []:
        if not isinstance(h, dict) or not h.get("name"):
            continue
        code = str(h.get("code") or "")
        if code not in trees:
            try:
                trees[code] = ast.parse(code)
            except (SyntaxError, ValueError, RecursionError):    # a newer Python's syntax: that function is left out
                trees[code] = None
        if trees[code] is None:
            continue
        defs = [n for n in ast.walk(trees[code]) if isinstance(n, _FUNCTIONS) and n.name == h["name"]]
        fn = next((n for n in defs if n.lineno == h.get("line") and n.col_offset == h.get("col")), None) or \
            (defs[0] if defs else None)
        if fn is not None:
            out[h["name"]] = (fn, int(h.get("cell") or 0), code, {id(n) for n in ast.walk(fn)},
                              str(h.get("origin") or ""))
    return out


def dump(program) -> dict:
    """A program as JSON (raises TypeError for something that isn't part of one)."""
    return {"format": FORMAT, "program": _enc(program)}


def load(data) -> Optional[object]:
    """The program dump() wrote, or None when it was written in another format."""
    if not isinstance(data, dict) or data.get("format") != FORMAT:
        return None
    prog = _dec(data.get("program"))
    return prog if isinstance(prog, (Program, ModelProgram, ReportProgram)) else None
