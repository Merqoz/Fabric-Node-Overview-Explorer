/* Fabric Explorer page.
   Open a workspace -> the map shows its structure (groups and items, nothing read yet).
   Select an item -> its content is read once (cached by the app) -> the map grows with what it
   reads, writes and runs. Refresh reads it again. */
"use strict";
(() => {
  // ============================================================ basics
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // name order with the numbers in order (nb_2 before nb_10); one collator, far quicker than localeCompare with options
  const numOrder = new Intl.Collator(undefined, {numeric: true}).compare;
  // The session key comes with the link the server prints. It is kept in this browser (this origin
  // only), so a link to a view without the key opens while the same Fabric Explorer runs.
  const HASH = new URLSearchParams(location.hash.slice(1));
  let KEY = HASH.get("k") || "";
  try { if (KEY) localStorage.setItem("fx.key", KEY); else KEY = localStorage.getItem("fx.key") || ""; } catch { /* private mode */ }
  const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const EXT_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M9 2.5h4.5V7M13.5 2.5 7 9M11 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h3"/></svg>';
  const PIN_SVG = '<svg class="pin" viewBox="0 0 16 16" aria-label="pinned highlight"><circle cx="9.5" cy="5.5" r="3.5" fill="currentColor"/><path d="M8 8 3.5 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const CHEV = '<svg class="chev" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3.5 2 7 5 3.5 8"/></svg>';
  const store = {
    get(k, d) { try { const v = localStorage.getItem("fx." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("fx." + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  // this page's own id: the app's window knows it has been closed when its page says bye
  const PAGE = Math.random().toString(36).slice(2) + Date.now().toString(36);

  async function api(path, body) {
    const headers = {"X-Session": KEY, "X-Page": PAGE};
    let res;
    try {
      res = await fetch(path, body === undefined ? {headers} : {
        method: "POST", headers: {...headers, "Content-Type": "application/json"}, body: JSON.stringify(body)});
    } catch {
      throw Object.assign(new Error("Fabric Explorer isn't running any more."), {hint: S.hello.desktop ? "Close this window and start Fabric Explorer again." : "Start it again with python run.py, then open the address it prints."});
    }
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    if (!res.ok) throw Object.assign(new Error((data && data.error) || `Request failed (${res.status})`), {hint: (data && data.hint) || "", status: res.status});
    return data;
  }

  // ============================================================ vocabulary
  const TYPES = {
    Lakehouse: ["Lakehouse", "Lakehouses", 1], Notebook: ["Notebook", "Notebooks", 2],
    DataPipeline: ["Data pipeline", "Data pipelines", 3], SemanticModel: ["Semantic model", "Semantic models", 4],
    Report: ["Report", "Reports", 5], SparkJobDefinition: ["Spark job definition", "Spark job definitions", 6],
    Dataflow: ["Dataflow", "Dataflows", 7], Environment: ["Environment", "Environments", 8],
    Warehouse: ["Warehouse", "Warehouses", 9], SQLEndpoint: ["SQL analytics endpoint", "SQL analytics endpoints", 30],
    Table: ["Table", "Tables", 40], Folder: ["Folder", "Folders", 41], External: ["Outside Fabric", "Outside Fabric", 42],
  };
  const typeName = (t, many) => TYPES[t] ? TYPES[t][many ? 1 : 0] : (s => many ? s + "s" : s)(String(t || "Item").replace(/([a-z])([A-Z])/g, "$1 $2"));
  const typeOrder = t => TYPES[t] ? TYPES[t][2] : 20;
  // in / out: how the link reads from the item at its target / source end
  const EDGE = {
    read:              {color: "read", w: 1.7, dash: [], arrow: true, flow: true, verb: "is read by", in: "Reads", out: "Read by"},
    write:             {color: "write", w: 1.7, dash: [], arrow: true, flow: true, verb: "writes", in: "Written by", out: "Writes"},
    maintain:          {color: "write", w: 1.2, dash: [2, 4], arrow: true, flow: false, verb: "maintains", in: "Maintained by", out: "Maintains"},
    run:               {color: "run", w: 1.4, dash: [8, 4], arrow: true, flow: true, verb: "runs", in: "Run by", out: "Runs"},
    refresh:           {color: "run", w: 1.3, dash: [8, 4], arrow: true, flow: true, verb: "refreshes", in: "Refreshed by", out: "Refreshes"},
    model_source:      {color: "serve", w: 1.6, dash: [], arrow: true, flow: true, verb: "feeds", in: "Tables it uses", out: "Used by semantic models"},
    report_model:      {color: "serve", w: 1.4, dash: [], arrow: true, flow: true, verb: "feeds", in: "Built on", out: "Reports built on it"},
    shortcut:          {color: "shortcut", w: 1.5, dash: [10, 3, 2, 3], arrow: true, flow: true, verb: "is the source of shortcut", in: "Shortcut to", out: "Shortcuts pointing here"},
    default_lakehouse: {color: "muted", w: 1.1, dash: [3, 3], arrow: false, flow: false, settings: true, verb: "uses as default lakehouse", in: "Default lakehouse of", out: "Default lakehouse"},
    attached:          {color: "muted", w: 1, dash: [1, 4], arrow: false, flow: false, settings: true, verb: "has attached", in: "Attached to", out: "Also attached"},
    environment:       {color: "muted", w: 1, dash: [1, 4], arrow: false, flow: false, settings: true, verb: "runs in", in: "Used by", out: "Environment"},
    references:        {color: "muted", w: 1, dash: [], arrow: true, flow: false, verb: "mentions", in: "Mentioned by", out: "Mentions"},
    structure:         {color: "gridStrong", w: 1, dash: [], arrow: false, flow: false},
  };
  const LINEAGE = new Set(["read", "write", "run", "refresh", "model_source", "report_model", "shortcut"]);
  const DATA_KINDS = new Set(["read", "write", "maintain", "model_source", "shortcut", "report_model", "run", "refresh", "references"]);

  // ============================================================ state
  const S = {
    hello: {}, ws: null, wsData: null, folders: new Map(), lakeInfo: {}, wsList: null, project: null,
    groupMode: store.get("groupMode", "type"),
    // Configuration layout 1 or 2 (how the map is arranged); an older copy kept "struct" / "free" under another key
    layout: store.get("configLayout", 1) === 2 ? 2 : 1,
    opts: Object.assign({tables: true, areas: true, structure: true, settings: true, snap: true}, store.get("opts", {})),
    hl: store.get("hl", "full"),
    nodes: new Map(), edges: new Map(), scans: new Map(), busy: new Map(),
    queue: [], running: 0, batch: {total: 0, done: 0}, concurrency: 4,
    shown: new Set(), hidden: new Set(), expanded: new Set(), contents: new Set(), treeOpen: new Set(), subState: new Map(),
    leftTab: "structure", colCache: new Map(), colLoading: new Set(), colTarget: null,
    tween: null, multi: new Set(), offsets: new Map(), offsets2: new Map(), space: false, focusOpen: true, ddOpen: new Set(), ddSec: new Map(), ddSecIds: new Map(), treeDD: new Set(), quietReads: new Set(), folderMode: new Set(), folderVis: new Map(), focusIds: null, bigCascade: 300, threadDir: store.get("threadDir", "both"), focusMode: null, addedBy: new Map(), pendingExpand: new Map(), pinned: null, colsOnMap: new Map(), modelColsOpen: new Map(),
    modelColsVisibleOnly: store.get("modelColsVisibleOnly", false), colStale: new Set(),
    focusAnchor: null, focusExtra: new Set(), focusOut: new Set(), flash: null, rowOrder: new Map(), secOrder: new Map(), linkedOnly: new Set(), lastDropped: new Set(), tableLinks: store.get("tableLinks", {}), dsScope: store.get("dsScope", "map"), dsFilter: "all",
    sel: null, selEdge: null, active: null, hover: null, hoverEdge: null, press: null,
    view: {x: 0, y: 0, k: 1}, logLast: 0, logRows: [], treeFilter: "", loadedAt: "",
  };
  let V = {nodes: [], edges: [], vis: new Set(), out: new Map(), inn: new Map(), adj: new Map()};

  // ============================================================ theme and colour
  let C = {}, FONT = "sans-serif";
  const F = {};                       // the map's fonts as canvas font strings, made again when the theme is read
  function setFonts() {
    const f = (style, px) => `${style} ${px}px ${FONT}`;
    Object.assign(F, {item: f(500, 12.5), lake: f(600, 13.5), small: f(500, 11.5), group: f(600, 12.5), tiny: f(400, 10.5),
      head: f(600, 11), pill: f(600, 12), mark: f(700, 11), badge: f(700, 10), far: f(600, 11.5),
      col: [f(400, 11), f(600, 11), f("italic 400", 11), f("italic 600", 11)]});      // a table's columns: [hidden * 2 + used]
  }
  setFonts();
  const MEDALLION = [["bronze", "#A96B33"], ["silver", "#7D8B98"], ["gold", "#B8901A"], ["platinum", "#5E8C8A"]];
  const PALETTE = ["#1E7F86", "#6A4C93", "#3F7F3F", "#2F5D8A", "#A23B72", "#8A5A00", "#4F6D7A", "#9C4F2E"];
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    for (const k of ["sheet", "grid", "gridStrong", "ink", "ink2", "muted", "card", "line", "read", "write", "run", "serve", "shortcut", "error", "halo"])
      C[k] = cs.getPropertyValue("--c-" + k).trim();
    C.areaFill = parseFloat(cs.getPropertyValue("--area-fill")) || 0.1;
    FONT = cs.getPropertyValue("--font-ui").trim() || "sans-serif";
    setFonts();
  }
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    $("#theme").textContent = t === "blueprint" ? "Sheet" : "Blueprint";
    store.set("theme", t);
    readColors();
    const bar = $('meta[name="theme-color"]');            // the app window's title bar takes this colour
    if (bar) bar.content = getComputedStyle(document.documentElement).getPropertyValue("--c-panel").trim() || bar.content;
    measureCache.clear(); fitCache.clear(); mixCache.clear();
    for (const n of S.nodes.values()) n.w = 0;
    if (S.ws) rebuildView(false);
    requestDraw();
  }
  // a colour with transparency, as the canvas wants it; the map asks for the same few on every frame, so they are kept
  const rgbaCache = new Map();
  function rgba(hex, a) {
    let byA = rgbaCache.get(hex);
    if (!byA) { if (rgbaCache.size > 256) rgbaCache.clear(); rgbaCache.set(hex, byA = new Map()); }
    let out = byA.get(a);
    if (out === undefined) {
      const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
      if (m) { const v = parseInt(m[1], 16); out = `rgba(${v >> 16 & 255},${v >> 8 & 255},${v & 255},${a})`; } else out = hex;
      if (byA.size < 64) byA.set(a, out);
    }
    return out;
  }
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function lakeColor(n) {
    if (!n || n.kind === "missing" || n.kind === "external") return C.muted;
    if (n.color) return n.color;
    const name = String(n.label || "").toLowerCase();
    for (const [k, c] of MEDALLION) if (name.includes(k)) return (n.color = c);
    return (n.color = PALETTE[hash(n.id) % PALETTE.length]);
  }
  const colorOf = n => (n.kind === "table" || n.kind === "file") ? lakeColor(S.nodes.get(n.parent)) :
    (holdsData(n.type) ? lakeColor(n) : ({DataPipeline: C.run, SemanticModel: C.serve, Report: C.serve}[n.type] || C.ink2));

  // ============================================================ workspace and links
  // restore: the map saved with a project (viewState), put back instead of the default arrangement
  async function openWorkspace(id, itemId = "", refresh = false, restore = null) {
    const ok = await openWorkspaceInner(id, itemId, refresh, restore);
    if (ok) emit("workspace", id);
    if (ok && pendingLink) {                                // a link to a view in this workspace: shown now
      const args = pendingLink;
      if (args.ws && args.ws !== S.ws.id) pendingLink = null;
      else if (views[args.view]) { pendingLink = null; showView(args.view, args); }
    }
    return ok;
  }
  async function openWorkspaceInner(id, itemId = "", refresh = false, restore = null) {
    closePops();
    const same = !restore && S.ws && S.ws.id === id;
    const keep = same ? new Map([...S.nodes.values()].filter(n => Number.isFinite(n.x)).map(n => [n.id, {x: n.x, y: n.y}])) : null;
    const keepView = same ? {...S.view} : null;
    const keepSel = same ? S.sel : null;
    if (!same && !restore) showEmpty("loading");
    setActivity(refresh ? "Reading the workspace again" : restore ? "Opening the project" : "Reading the workspace", true);
    try {
      const data = await api(`/api/workspace?id=${encodeURIComponent(id)}${refresh ? "&refresh=1" : ""}`);
      if (!same) { S.queue = []; S.batch = {total: 0, done: 0}; }
      resetModel(same);
      if (restore) { resetView(); useGroupMode(restore.groupMode); }
      else if (!same && S.project && S.project.workspace.id !== data.workspace.id) S.project = null;   // another workspace: a new project
      S.ws = data.workspace; S.wsData = data; S.loadedAt = data.loadedAt;
      S.folders = new Map(data.folders.map(f => [f.id, f]));
      S.lakeInfo = data.lakehouses || {};
      for (const it of data.items) S.nodes.set("item:" + it.id, {
        id: "item:" + it.id, kind: "item", type: it.type, label: it.name, itemId: it.id, url: it.url,
        scannable: it.scannable, folderId: it.folderId, workspaceId: data.workspace.id, x: NaN, y: NaN, w: 0, h: 0});
      rebuildGroups();
      if (!same) {
        S.expanded.clear(); S.treeOpen.clear(); S.shown.clear(); S.hidden.clear(); S.contents.clear(); S.colTarget = null;
        for (const n of S.nodes.values()) if (n.kind === "group" && defaultOpen(n)) { S.expanded.add(n.id); S.treeOpen.add(n.id); }
      }
      for (const sc of data.scans || []) applyScan(sc, true);
      if (restore) {                    // the selection and the columns shown on the map shape the arrangement too
        restoreView(restore);
        S.sel = restore.sel && S.nodes.has(restore.sel) ? restore.sel : null;
        S.multi = new Set(S.sel ? [S.sel] : []);
        if (restore.colTarget && S.nodes.has(restore.colTarget)) S.colTarget = restore.colTarget;
        await loadMapColumns().catch(() => { /* shown per table */ });
      }
      if (keep) for (const [nid, p] of keep) { const n = S.nodes.get(nid); if (n) Object.assign(n, p); }
      placeInitial();
      rebuildView(false);
      hideEmpty();
      $("#wsName").textContent = S.ws.name;
      const v = restore && restore.view;
      if (v && [v.x, v.y, v.k].every(Number.isFinite) && v.k > 0) { S.view = {x: v.x, y: v.y, k: v.k}; if (!anyOnScreen()) fit(false); }
      else if (keepView) S.view = keepView; else fit(false);
      if (!restore) S.sel = keepSel && S.nodes.has(keepSel) ? keepSel : null;
      computeActive();
      renderAll();
      setActivity("");
      for (const note of data.notes || []) console.info(note);
      if (itemId) reveal("item:" + itemId);
      if (refresh) dataRev++;
      if (!S.hello.account) refreshAccount();
      updateProject();
      refreshLog();
      return true;
    } catch (err) {
      setActivity("");
      if (same) toast(err.message); else showEmpty("error", err);
      return false;
    }
  }
  function defaultOpen(g) {
    if (S.groupMode === "type") return (S.hello.openGroups || ["Lakehouse", "Notebook"]).includes(g.key);
    return g.members.length <= 40;
  }
  async function openLink(text, msg) {
    if (openViewLink(text)) { closePops(); return; }                // a Fabric Explorer link to a view
    const t = String(text || "").trim();
    if (!t) return;
    const say = (m, bad) => { if (msg) { msg.textContent = m; msg.classList.toggle("bad", !!bad); } else if (bad) toast(m); };
    say("Looking it up…");
    try {
      const r = await api(`/api/link?text=${encodeURIComponent(t)}`);
      if (r.error) { say(r.error, true); return; }
      say("");
      if (S.ws && S.ws.id === r.workspaceId) { closePops(); hideStart(); if (r.itemId) reveal("item:" + r.itemId); return; }
      await openOrOffer(r.workspaceId, r.itemId || "", msg, t);
    } catch (err) { say(err.message, true); }
  }
  // A workspace that was saved as a project before: ask whether to open the project (instant, as it
  // was left) or the workspace as a new project. pasted: what to put back in the start page's box.
  async function openOrOffer(wsId, itemId, msg, pasted = "") {
    const saved = (await projectsFor(wsId)).filter(p => !p.broken && !!p.demo === !!S.hello.demo);
    if (!saved.length) {
      if (!confirmLeave("Open another workspace", wsId)) return;
      await openWorkspace(wsId, itemId);
      return;
    }
    if (!msg) {                                              // pasted on the page: ask on the start page
      showStart();
      if (pasted && $("#emptyLink")) $("#emptyLink").value = pasted;
      msg = $("#emptyMsg");
    }
    msg.classList.remove("bad");
    msg.innerHTML = `<span class="offer-q">You've saved this workspace as a project before. Open the project as you left it, or the workspace as a new project?</span>
      <span class="offer">${saved.map(p => `<button class="btn small primary" data-offer="${esc(p.id)}" title="Saved ${esc(fmtWhen(p.savedAt))}">Open ${esc(p.name)}</button>`).join("")}<button class="btn small" data-offer="">New project</button></span>`;
    msg.onclick = ev => {
      const b = ev.target.closest("[data-offer]");
      if (!b) return;
      msg.onclick = null; msg.textContent = "";
      if (b.dataset.offer) openProject(b.dataset.offer, itemId, wsId);
      else if (confirmLeave("Open another workspace", wsId)) openWorkspace(wsId, itemId);
    };
  }
  async function loadWorkspaces() {
    if (S.wsList) return S.wsList;
    try { S.wsList = (await api("/api/workspaces")).value; } catch (err) { S.wsList = null; throw err; }
    return S.wsList;
  }
  async function renderWsList(list, filterInput) {
    list.innerHTML = '<li class="muted" style="padding:6px 8px">Loading your workspaces…</li>';
    let all;
    try { all = await loadWorkspaces(); } catch (err) { list.innerHTML = `<li class="msg bad" style="padding:6px 8px">${esc(err.message)}</li>`; return; }
    const draw = () => {
      const q = (filterInput.value || "").trim().toLowerCase();
      const hits = all.filter(w => !q || w.name.toLowerCase().includes(q)).slice(0, 200);
      list.innerHTML = hits.length ? hits.map(w => `<li><button data-ws="${esc(w.id)}" class="${S.ws && S.ws.id === w.id ? "on" : ""}"><span>${esc(w.type === "Personal" ? "My workspace" : w.name)}</span>${S.ws && S.ws.id === w.id ? "<small>open now</small>" : ""}</button></li>`).join("")
        : '<li class="muted" style="padding:6px 8px">No workspace matches.</li>';
    };
    filterInput.oninput = draw;
    draw();
  }

  // ============================================================ saved projects
  // A project keeps a workspace's cache (everything read) on disk, with the map as it was left
  // (projects.py). VIEW_* are the parts of the map saved with it; SIG_* the ones that count as a
  // change still to save (not the selection, the open panels or the zoom).
  const VIEW_SETS = ["shown", "hidden", "expanded", "treeOpen", "contents", "folderMode", "linkedOnly", "treeDD", "ddOpen", "lastDropped"];
  const VIEW_MAPS = ["folderVis", "colsOnMap", "offsets", "offsets2", "rowOrder", "secOrder", "addedBy", "subState", "modelColsOpen"];
  const SIG_SETS = ["shown", "hidden", "expanded", "contents", "folderMode", "linkedOnly"];
  const SIG_MAPS = ["folderVis", "colsOnMap", "offsets", "offsets2", "rowOrder", "secOrder"];
  let dataRev = 0, savedRev = 0, savedSig = "";          // dataRev counts what was read or forgotten
  // where things are needn't be saved: the arrangement follows from what's on the map, the configuration
  // layout, your moves (offsets in layout 1, offsets2 in layout 2) and the chain lined up (focusIds)
  function viewState() {
    const v = {version: 1, groupMode: S.groupMode, layout: S.layout, sel: S.sel, pinned: S.pinned, colTarget: S.colTarget, view: {...S.view},
      focusIds: S.focusIds ? [...S.focusIds] : null};
    for (const k of VIEW_SETS) v[k] = [...S[k]];
    for (const k of VIEW_MAPS) v[k] = [...S[k]];
    return v;
  }
  // put a saved map back (after the project's reads are applied)
  function restoreView(v) {
    const list = x => Array.isArray(x) ? x : [];
    for (const k of VIEW_SETS) { S[k].clear(); for (const id of list(v[k])) S[k].add(id); }
    for (const k of VIEW_MAPS) { S[k].clear(); for (const e of list(v[k])) if (Array.isArray(e) && e.length === 2) S[k].set(e[0], e[1]); }
    if (v.layout === 1 || v.layout === 2) useLayout(v.layout);            // projects saved before there were two keep the one in use
    S.pinned = v.pinned && S.nodes.has(v.pinned) ? v.pinned : null;
    S.focusIds = list(v.focusIds).length > 1 ? new Set(v.focusIds) : null;
  }
  // every choice made on the map back to how a workspace opens (before a project's map is put back)
  function resetView() {
    for (const k of [...VIEW_SETS, ...VIEW_MAPS]) S[k].clear();
    S.pinned = null; S.focusMode = null; S.focusAnchor = null; S.focusExtra = new Set(); S.focusOut = new Set();
    S.focusIds = null; S.lastDropped = new Set(); S.pendingExpand.clear(); S.quietReads.clear();
    S.colCache.clear(); S.colStale.clear(); S.colTarget = null; S.ddSec.clear(); S.ddSecIds = new Map();
  }
  function useGroupMode(mode) {
    if ((mode !== "type" && mode !== "folder") || mode === S.groupMode) return;
    S.groupMode = mode; store.set("groupMode", mode);
    for (const o of document.querySelectorAll("[data-group]")) o.setAttribute("aria-pressed", String(o.dataset.group === mode));
  }
  // Configuration layout 1 or 2: the choice, remembered, and the layout button showing it
  const LAYOUTS = {1: "Configuration layout 1", 2: "Configuration layout 2"};
  function useLayout(n) {
    S.layout = n === 2 ? 2 : 1; store.set("configLayout", S.layout);
    $("#layoutBtn").textContent = LAYOUTS[S.layout];
    for (const b of document.querySelectorAll("[data-layout]")) {
      const on = Number(b.dataset.layout) === S.layout;
      b.setAttribute("aria-checked", String(on)); b.querySelector(".ctx-check").textContent = on ? "\u2713" : "";
    }
  }
  function setLayout(n) {
    if ((n === 2 ? 2 : 1) === S.layout) return;
    useLayout(n);
    if (!S.ws) return;
    layoutStructured(true);
    updateProject();
    setTimeout(() => fit(true), REDUCED ? 0 : 480);                     // after the map has rearranged
  }
  // your moves are kept for each layout on its own
  const moves = () => S.layout === 2 ? S.offsets2 : S.offsets;
  function viewSig() {
    const byKey = (a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    const parts = [S.groupMode, S.pinned || "", S.layout];
    for (const k of SIG_SETS) parts.push([...S[k]].sort());
    for (const k of SIG_MAPS) parts.push([...S[k]].sort(byKey));
    return JSON.stringify(parts);
  }
  const currentProject = () => S.project && S.ws && S.project.workspace.id === S.ws.id ? S.project : null;
  // read or changed on the map since the project was saved (or opened); without a project: anything read
  function unsaved() {
    if (!S.ws) return false;
    if (!currentProject()) return S.scans.size > 0;
    return dataRev !== savedRev || viewSig() !== savedSig;
  }
  function markSaved(rev = dataRev, sig = viewSig()) { savedRev = rev; savedSig = sig; updateProject(); }
  // the Save button, its dot while there are changes to save, and the window's title
  function updateProject() {
    const btn = $("#projButton"), cur = currentProject(), dirty = unsaved();
    btn.disabled = !S.ws;
    $("#projLabel").textContent = cur ? "Save" : "Save project";
    $("#projDot").hidden = !dirty;
    btn.title = !S.ws ? "Open a workspace first" : cur ? `Save ${cur.name} (Ctrl+S): ${dirty ? "it has changes that aren't saved yet" : "everything is saved"}`
      : "Save what you've read and the map as a project, to open it again next time (Ctrl+S)";
    const title = S.ws ? `${dirty ? "● " : ""}${cur ? cur.name : S.ws.name} | Fabric Explorer` : "Fabric Explorer";
    if (document.title !== title) document.title = title;
  }
  // before something replaces what is open: true when it may go ahead. wsId: the workspace it opens
  function confirmLeave(what, wsId = "") {
    if (!S.ws || !unsaved()) return true;
    const cur = currentProject();
    if (!cur && wsId !== S.ws.id) return true;           // what was read stays in memory until the app is closed
    return window.confirm(cur
      ? `${cur.name} has changes that aren't saved yet.\n\n${what} anyway? Cancel to go back and save them (Ctrl+S).`
      : `What you've read in ${S.ws.name} isn't saved as a project.\n\n${what} anyway? Cancel to go back and save it (Ctrl+S).`);
  }
  async function projectsFor(wsId) {
    try { return ((await api("/api/projects")).projects || []).filter(p => p.workspace && p.workspace.id === wsId); }
    catch { return []; }
  }
  async function renderProjects() {
    const list = $("#projList"), dir = $("#projDirPath");
    if (!list) return;
    let r;
    try { r = await api("/api/projects"); }
    catch (err) { list.innerHTML = `<li class="proj-none bad">${esc(err.message)}</li>`; return; }
    if (dir) { dir.textContent = r.dir; dir.title = r.dir; }
    const cur = currentProject(), all = r.projects || [];
    if (!all.length) { list.innerHTML = '<li class="proj-none">No saved projects yet. Open a workspace, read what you need, then <b>Save project</b> (Ctrl+S): the next start opens it from here, as you left it.</li>'; return; }
    list.innerHTML = all.map(p => {
      const c = p.counts || {}, other = !p.broken && !!p.demo !== !!S.hello.demo, on = !!cur && cur.id === p.id;
      const meta = p.broken ? "Its project.json can't be read." : other ? (p.demo ? "Saved from the demo: start with --demo to open it." : "A real workspace's: start without --demo to open it.")
        : [p.workspace.name && p.workspace.name !== p.name ? p.workspace.name : "", Number.isFinite(c.items) ? `${c.read || 0} of ${c.items} items read` : "", p.savedAt ? `saved ${fmtWhen(p.savedAt)}` : ""].filter(Boolean).join(" · ");
      return `<li><button class="proj-row${on ? " on" : ""}" data-proj="${esc(p.id)}" data-pws="${esc(p.workspace.id)}"${p.broken || other ? " disabled" : ""} title="${esc(p.broken || other ? meta : `Open ${p.name}`)}">
        <span class="pr-name">${esc(p.name)}${p.demo ? ' <span class="u">demo</span>' : ""}${on ? " <small>open now</small>" : ""}</span><span class="pr-meta">${esc(meta)}</span></button></li>`;
    }).join("");
  }
  async function openProject(id, itemId = "", wsId = "") {
    const cur = currentProject();
    if (cur && cur.id === id && !unsaved()) { closePops(); hideStart(); if (itemId) reveal("item:" + itemId); return; }
    if (!confirmLeave(`Open ${id}`, wsId || (cur && cur.id === id ? S.ws.id : ""))) return;
    closePops();
    showEmpty("loading", null, "Opening the project", "Putting back what was read and the map as it was left. Nothing is read from Fabric for it.");
    let r;
    try { r = await api("/api/projects/open", {id}); }
    catch (err) { showEmpty("error", err, "That project couldn't be opened"); return; }
    const before = S.project;
    S.project = r.project;
    if (await openWorkspace(r.workspaceId, itemId, false, r.view || {})) { markSaved(); toast(`Opened ${r.project.name}, as saved ${fmtWhen(r.project.savedAt)}.`); }
    else S.project = before;
  }
  async function saveProject(name, replace = false) {
    if (!S.ws) return false;
    const nm = String(name ?? "").trim(), pop = !$("#projPop").hidden, msg = $("#projMsg");
    const say = (m, bad) => { if (pop) { msg.textContent = m; msg.classList.toggle("bad", !!bad); } else if (m) toast(m); };
    if (!nm) { say("Give the project a name.", true); return false; }
    const cur = currentProject(), rev = dataRev, sig = viewSig();
    say("Saving…"); setActivity("Saving the project", true);
    let r;
    try { r = await api("/api/projects/save", {name: nm, workspaceId: S.ws.id, view: viewState(), replace, current: cur ? cur.id : ""}); }
    catch (err) { setActivity(""); say(err.message, true); return false; }
    setActivity("");
    if (r.exists) {
      const o = r.project, other = o.workspace.id !== S.ws.id ? `, of the workspace ${o.workspace.name || o.workspace.id}` : "";
      if (!window.confirm(`There's already a project called ${o.name}${other}, saved ${fmtWhen(o.savedAt)}.\n\nReplace it with this one?`)) { say("Not saved. Choose another name, or save again and replace it.", true); return false; }
      return saveProject(nm, true);
    }
    S.project = r.project;
    markSaved(rev, sig);
    closePops();
    toast(`Saved ${r.project.name}.`);
    return true;
  }
  function openProjPop() {
    if (!S.ws || !togglePop("#projButton", "#projPop")) return;
    const cur = currentProject(), input = $("#projName");
    $("#projHead").innerHTML = cur
      ? `<b>${esc(cur.name)}</b>, saved ${esc(fmtWhen(cur.savedAt))}. ${unsaved() ? "It has changes that aren't saved yet." : "Everything is saved."}`
      : `Not saved yet. A project keeps everything read from <b>${esc(S.ws.name)}</b> and the map as it is, so the next start can open it without reading it again.`;
    input.value = cur ? cur.name : S.ws.name;
    $("#projMsg").textContent = ""; $("#projMsg").classList.remove("bad");
    setTimeout(() => { input.focus(); input.select(); }, 20);
  }
  function showStart() { closePops(); showEmpty("start"); }
  // back from the start page to the map behind it
  function hideStart() { if (S.ws && !$("#empty").hidden && $("#empty").dataset.mode !== "loading") { hideEmpty(); renderTitle(); } }
  async function showProjectsFolder() { try { await api("/api/projects/folder", {}); } catch (err) { toast(err.message); } }
  // the columns shown on the map with a project come from its cache, not from Fabric
  function loadMapColumns() {
    const need = [...S.colsOnMap.keys()].map(id => S.nodes.get(id)).filter(n => n && n.kind === "table" && colKey(n) && !S.colCache.has(colKey(n)));
    return need.length ? loadColumnsMany(need) : Promise.resolve();
  }
  function showAccount() { $("#account").textContent = S.hello.account ? (S.hello.demo ? S.hello.account : `Signed in as ${S.hello.account}`) : ""; }
  // the account is known after the first sign-in, which happens when something is first read
  async function refreshAccount() {
    try { const h = await api("/api/hello"); S.hello.account = h.account; S.hello.signedIn = h.signedIn; showAccount(); } catch { /* shown where it matters */ }
  }
  function fmtWhen(iso) {
    const d = new Date(iso);
    if (!iso || isNaN(d)) return "";
    if (d.toDateString() === new Date().toDateString()) return `today ${d.toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"})}`;
    return d.toLocaleString([], {day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"});
  }
  // in the app's own window, links open in your normal browser, where you're signed in to Fabric
  function openExternal(url) {
    if (!S.hello.desktop) { window.open(url, "_blank", "noopener"); return; }
    api("/api/open", {url}).catch(err => toast(err.message));
  }

  // ============================================================ model
  function resetModel(keepScans) {
    const scans = keepScans ? [...S.scans.values()] : [];
    S.nodes.clear(); S.edges.clear(); S.scans.clear();
    if (!keepScans) { S.busy.clear(); S.sel = null; S.selEdge = null; S.active = null; S.hover = null; S.multi = new Set(); S.offsets = new Map(); S.offsets2 = new Map(); }
    return scans;
  }
  function folderPath(fid) {
    const parts = [];
    for (let f = S.folders.get(fid), guard = 0; f && guard < 12; f = S.folders.get(f.parentId), guard++) parts.unshift(f.name);
    return parts.join(" / ") || "Folder";
  }
  function rebuildGroups() {
    for (const [id, n] of S.nodes) if (n.kind === "group") S.nodes.delete(id);
    const groups = new Map();
    for (const n of S.nodes.values()) {
      if (n.kind !== "item" || n.external) continue;
      const key = S.groupMode === "folder" ? (n.folderId || "root") : n.type;
      const gid = `grp:${S.groupMode}:${key}`;
      n.group = gid;
      if (!groups.has(gid)) groups.set(gid, {key, members: []});
      groups.get(gid).members.push(n.id);
    }
    for (const [gid, g] of groups) {
      const label = S.groupMode === "folder" ? (g.key === "root" ? "Not in a folder" : folderPath(g.key)) : typeName(g.key, true);
      const order = S.groupMode === "folder" ? (g.key === "root" ? 999 : 0) : typeOrder(g.key);
      S.nodes.set(gid, {id: gid, kind: "group", key: g.key, label, members: g.members, order, x: NaN, y: NaN, w: 0, h: 0});
    }
  }
  function applyScan(res, quiet) {
    const itemId = res.itemId;
    for (const [id, e] of S.edges) if (e.from === itemId) S.edges.delete(id);
    S.scans.set(itemId, res);
    const anchor = "item:" + itemId, added = [];
    for (const nd of res.nodes || []) {
      let n = S.nodes.get(nd.id);
      if (!n) { n = {...nd, x: NaN, y: NaN, w: 0, h: 0, anchor}; S.nodes.set(nd.id, n); }
      else {
        for (const [k, v] of Object.entries(nd)) {
          if (v === "" || v === null || v === undefined) continue;
          if (n.kind === "item" && (k === "label" || k === "kind")) continue;
          if (k === "listed" && !v) continue;
          n[k] = v;
        }
      }
      if (quiet !== "silent" && (!quiet || !S.hidden.has(n.id)) && n.kind !== "table" && n.kind !== "file" && !S.hidden.has(n.id) && !S.shown.has(n.id)) {
        S.shown.add(n.id); if (n.id !== anchor) added.push(n.id);
      }
    }
    S.addedBy.set(itemId, [...new Set([...(S.addedBy.get(itemId) || []), ...added])]);
    for (const e of res.edges || []) S.edges.set(`${e.id}@${itemId}`, {...e, from: itemId});
    if (!quiet) { S.shown.add(anchor); }
  }

  // Unload: forget what was read for these items (here and in the app's memory). They go back to
  // "not read", their links leave the map, and whatever only those reads knew about goes too.
  async function unload(itemIds) {
    const out = await unloadInner(itemIds);
    for (const id of itemIds) emit("scan", id);
    return out;
  }
  async function unloadInner(itemIds) {
    const ids = [...new Set(itemIds)].filter(id => S.scans.has(id) && !S.busy.has(id));
    if (!ids.length) { toast("Nothing to unload: none of these has been read."); return; }
    try { await api("/api/unload", {workspaceId: S.ws.id, itemIds: ids}); }
    catch (err) { toast(err.message); return; }
    forgetLocally(ids, false);
    dataRev++;
    rebuildView(); renderAll(); renderColumns(); refreshLog();
    toast(`Unloaded ${ids.length} item${ids.length === 1 ? "" : "s"}: back to not read.`);
  }
  // Drop what was read for these items from the page. keep (a refresh): the choices made on the map
  // stay (tickboxes, Folders, Contents, columns shown), since the same items come back with the new read.
  function forgetLocally(ids, keep) {
    const added = new Set();
    for (const id of ids) {
      const nid = "item:" + id, n = S.nodes.get(nid);
      if (n && holdsData(n.type)) {
        if (keep) for (const t of lakeData(nid)) { const k = colKey(t); if (k) { S.colCache.delete(k); S.colStale.add(k); } }
        else { resetLake(nid); S.treeDD.delete(nid); for (const k of [...S.ddOpen]) if (k.endsWith("|" + nid)) S.ddOpen.delete(k); }
      }
      S.scans.delete(id);
      for (const [eid, e] of S.edges) if (e.from === id) S.edges.delete(eid);
      if (!keep) { for (const a of S.addedBy.get(id) || []) added.add(a); S.addedBy.delete(id); }
    }
    const known = new Set(), listed = new Set();
    for (const sc of S.scans.values()) for (const nd of sc.nodes || []) { known.add(nd.id); if (nd.listed) listed.add(nd.id); }
    for (const [id, n] of [...S.nodes]) {
      if ((n.kind === "item" && !n.external) || n.kind === "group" || n.kind === "schema") continue;
      if (!known.has(id)) { S.nodes.delete(id); S.multi.delete(id); if (!keep) { S.shown.delete(id); S.hidden.delete(id); } continue; }
      if (isTable(n) && !listed.has(id)) { delete n.listed; delete n.format; delete n.tableType; delete n.shortcut; }
    }
    if (keep) return;
    for (const a of added) if (!known.has(a)) S.shown.delete(a);   // put on the map by those reads only
    if (S.sel && !S.nodes.has(S.sel)) S.sel = null;
    if (S.colTarget && !S.nodes.has(S.colTarget)) S.colTarget = null;
    if (S.focusMode) for (const id of [...S.focusMode]) if (!S.nodes.has(id)) S.focusMode.delete(id);
  }
  // Refresh: read the items again from Fabric, dropping what was read before (so removed tables and
  // links go), while everything chosen on the map stays as it is
  function refreshItems(itemIds) {
    const ids = [...new Set(itemIds)].filter(id => !S.busy.has(id));
    if (!ids.length) return;
    forgetLocally(ids.filter(id => S.scans.has(id)), true);
    for (const id of ids) enqueue(id, true);
    toast(`Reading ${ids.length === 1 ? "it" : ids.length + " items"} again from Fabric…`);
  }
  const readIds = nodes => nodes.filter(n => n && n.kind === "item" && !n.external && S.scans.has(n.itemId)).map(n => n.itemId);

  // ============================================================ what is on the map
  function hasDataEdge(id) {
    for (const e of S.edges.values()) if ((e.source === id || e.target === id) && DATA_KINDS.has(e.kind)) return true;
    return false;
  }
  const isTable = n => !!n && (n.kind === "table" || n.kind === "file");
  // items that hold datasets (tables under schemas, folders) and get the lakehouse features
  const holdsData = t => t === "Lakehouse" || t === "Warehouse";
  // the folder a table or Files folder sits in: "t:<schema>", "t:Tables" (no schemas) or "files"
  const secKeyOf = t => t.kind === "file" ? "files" : "t:" + (t.schema || "Tables");
  const folderId = (lid, key) => `fold:${lid}|${key}`;
  function itemOnMap(n) {
    if (S.hidden.has(n.id)) return false;
    return S.shown.has(n.id) || (S.expanded.has(n.group) && (n.type !== "SQLEndpoint" || S.groupMode === "folder"));
  }
  // What a link to a node is drawn to: the node itself, else a dataset's folder (collapsed on the map),
  // else its lakehouse. A folder taken off the map (Folders on) takes its datasets' links with it.
  function standInOf(id, vis) {
    if (vis.has(id)) return id;
    const n = S.nodes.get(id);
    if (!n || !isTable(n) || !n.parent) return null;
    const f = folderId(n.parent, secKeyOf(n));
    if (vis.has(f)) return f;
    if (S.folderMode.has(n.parent) && S.folderVis.get(f) === false) return null;
    return vis.has(n.parent) ? n.parent : null;
  }
  // On the map: ticked items; tables and folders linked to something on the map (or shown as a
  // lakehouse's contents); items elsewhere only while something on the map links to them. So taking
  // a notebook off the map also takes away the tables only it touches, and taking a folder off the map
  // takes away what is there only through its datasets (tiedAway). Focus mode shows exactly what is focused.
  let AWAY = new Set();                         // left off the map only because of folders taken off it
  function computeVisible() {
    AWAY = new Set();
    let vis = visibleWithout(AWAY);
    for (let round = 0; round < 12 && !S.focusMode; round++) {       // what leaves can take more with it
      const more = tiedAway(vis, AWAY);
      if (!more.size) break;
      for (const id of more) AWAY.add(id);
      vis = visibleWithout(AWAY);
    }
    return vis;
  }
  function visibleWithout(gone) {
    const vis = new Set();
    for (const n of S.nodes.values()) {
      if (n.kind === "group") { if (S.opts.structure) vis.add(n.id); }
      else if (n.kind === "item" && !n.external && itemOnMap(n) && !gone.has(n.id)) vis.add(n.id);
    }
    const touches = new Map();
    const touch = (a, b) => { let l = touches.get(a); if (!l) touches.set(a, l = []); l.push(b); };
    for (const e of S.edges.values()) { touch(e.source, e.target); touch(e.target, e.source); }
    const cand = new Set();
    for (const n of S.nodes.values()) {
      if (!isTable(n) || S.hidden.has(n.id)) continue;
      if ((S.contents.has(n.parent) && n.listed) || S.shown.has(n.id)) { cand.add(n.id); continue; }
      for (const o of touches.get(n.id) || []) { const m = S.nodes.get(o); if (m && !isTable(m) && vis.has(o)) { cand.add(n.id); break; } }
    }
    for (const n of S.nodes.values()) {             // the source of a shortcut that is on the map
      if (!isTable(n) || cand.has(n.id) || S.hidden.has(n.id)) continue;
      for (const o of touches.get(n.id) || []) if (cand.has(o)) { cand.add(n.id); break; }
    }
    const candParents = new Set([...cand].map(id => S.nodes.get(id).parent));
    for (const n of S.nodes.values()) {
      if (vis.has(n.id) || n.kind === "group" || n.kind === "schema" || isTable(n) || S.hidden.has(n.id) || gone.has(n.id)) continue;
      if (n.kind === "item" && !n.external) continue;
      if (candParents.has(n.id) || (touches.get(n.id) || []).some(o => vis.has(o) || cand.has(o))) vis.add(n.id);
    }
    if (S.opts.tables) for (const id of cand) if (vis.has(S.nodes.get(id).parent)) vis.add(id);
    // Folders (schemas, Tables, Files) of the lakehouses whose Folders option is on. A folder shows
    // when its own tickbox says so; until then, when one of its datasets is on the map. The datasets
    // on the map hang under their folder.
    for (const n of S.nodes.values()) if (isTable(n)) n.schemaNode = undefined;
    const counts = new Map();
    for (const lid of S.folderMode) {
      const lh = S.nodes.get(lid);
      if (!lh || !vis.has(lid)) continue;
      const {tables, folders} = lakeLists(lh), secs = new Map();
      for (const t of [...tables, ...folders]) { const k = secKeyOf(t); if (!secs.has(k)) secs.set(k, []); secs.get(k).push(t); }
      for (const [k, list] of secs) {
        const fid = folderId(lid, k), shown = list.filter(t => vis.has(t.id));
        if (!(S.folderVis.has(fid) ? S.folderVis.get(fid) : shown.length > 0)) continue;
        if (!S.nodes.has(fid)) S.nodes.set(fid, {id: fid, kind: "schema", type: "Folder", sec: k, label: k === "files" ? "Files" : k.slice(2),
          parent: lid, x: NaN, y: NaN, w: 0, h: 0});
        vis.add(fid);
        for (const t of shown) t.schemaNode = fid;
        counts.set(fid, shown.length);
      }
    }
    for (const n of S.nodes.values()) if (n.kind === "schema") n.count = counts.get(n.id) || 0;
    // focus mode: exactly the focused items, whatever their tickboxes say (and the folders of focused tables)
    if (S.focusMode) {
      const folders = new Set();
      for (const id of S.focusMode) { const t = S.nodes.get(id); if (t && t.schemaNode) folders.add(t.schemaNode); }
      for (const id of [...vis]) if (!S.focusMode.has(id) && !folders.has(id)) vis.delete(id);
      for (const id of S.focusMode) { const n = S.nodes.get(id); if (n && n.kind !== "group" && n.kind !== "schema") vis.add(id); }
    }
    if (!S.linkedOnly.size) LINKED = new Set();
    // Lakehouses showing their linked tables only: a dataset stays when it has a line to something else
    // on the map (a notebook, pipeline, model, another lakehouse's table, or what stands in for it).
    if (S.linkedOnly.size) {
      const standIn = id => standInOf(id, vis);
      const linked = new Set();
      for (const e of S.edges.values()) for (const [a, b] of [[e.source, e.target], [e.target, e.source]]) {
        const t = S.nodes.get(a);
        if (!t || !isTable(t) || !S.linkedOnly.has(t.parent)) continue;      // also the ones in a collapsed folder
        const r = standIn(b);
        if (r && r !== a && r !== t.parent && r !== folderId(t.parent, secKeyOf(t))) linked.add(a);
      }
      LINKED = linked;
      const keepFolders = new Set([...linked].map(id => { const t = S.nodes.get(id); return folderId(t.parent, secKeyOf(t)); }));
      for (const id of [...vis]) { const n = S.nodes.get(id); if (n && isTable(n) && S.linkedOnly.has(n.parent) && !linked.has(id)) vis.delete(id); }
      for (const id of [...vis]) { const n = S.nodes.get(id); if (n && n.kind === "schema" && S.linkedOnly.has(n.parent) && !keepFolders.has(id)) vis.delete(id); }
    }
    return vis;
  }
  // A dataset off the map in a folder taken off the map has nothing standing in for it (standInOf), so its
  // links aren't drawn. What is on the map only through such datasets leaves it too: an item (or a node
  // outside Fabric) linked to them that isn't kept, i.e. tied to a dataset, folder, lakehouse or warehouse
  // on the map, directly or through items that are. Being run or refreshed by a kept item doesn't keep it
  // (what runs it stays with it, not the other way round); settings lines don't count. What is reached from
  // the ones that go, through others not kept, goes as well, unless a kept item runs or refreshes it or one
  // linked to it. gone: what went in earlier rounds.
  function tiedAway(vis, gone) {
    const out = new Set(), away = new Set();
    for (const n of S.nodes.values()) if (isTable(n) && vis.has(n.parent) && !standInOf(n.id, vis)) away.add(n.id);
    if (!away.size && !gone.size) return out;
    const holders = new Set();
    for (const n of S.nodes.values()) if (isTable(n) && n.parent) holders.add(n.parent);
    const movable = id => {
      const n = S.nodes.get(id);
      return !!n && vis.has(id) && !holders.has(id) && (n.kind === "external" || ((n.kind === "item" || n.kind === "missing") && !holdsData(n.type)));
    };
    const adj = new Map();
    for (const e of S.edges.values()) {
      if (!EDGE[e.kind] || EDGE[e.kind].settings) continue;
      for (const id of [e.source, e.target]) { let l = adj.get(id); if (!l) adj.set(id, l = []); l.push(e); }
    }
    const other = (e, id) => e.source === id ? e.target : e.source;
    const carries = (e, from) => !((e.kind === "run" || e.kind === "refresh") && e.source === from);
    const kept = new Set(), stack = [];
    for (const [id, list] of adj) {
      if (movable(id) && list.some(e => { const o = other(e, id); return !movable(o) && !away.has(o) && standInOf(o, vis) && carries(e, o); })) { kept.add(id); stack.push(id); }
    }
    while (stack.length) {
      const id = stack.pop();
      for (const e of adj.get(id)) { const o = other(e, id); if (!kept.has(o) && movable(o) && carries(e, id)) { kept.add(o); stack.push(o); } }
    }
    const loose = id => movable(id) && !kept.has(id);
    for (const [id, list] of adj) if (loose(id) && list.some(e => away.has(other(e, id)))) out.add(id);
    const reached = new Set();
    const reach = from => { for (const e of adj.get(from) || []) { const o = other(e, from); if (loose(o) && !out.has(o) && !reached.has(o)) { reached.add(o); stack.push(o); } } };
    for (const id of [...out, ...gone]) reach(id);
    while (stack.length) reach(stack.pop());
    const stays = id => !out.has(id) && !reached.has(id) && !gone.has(id) && !away.has(id) && !!standInOf(id, vis);
    const held = new Set();
    for (const id of reached) if (adj.get(id).some(e => stays(other(e, id)))) { held.add(id); stack.push(id); }
    while (stack.length) {
      const id = stack.pop();
      for (const e of adj.get(id)) { const o = other(e, id); if (reached.has(o) && !held.has(o)) { held.add(o); stack.push(o); } }
    }
    for (const id of reached) if (!held.has(id)) out.add(id);
    return out;
  }
  function rebuildView(heat = true) {
    const linked = new Set();
    for (const e of S.edges.values()) { linked.add(e.source); linked.add(e.target); }
    for (const id of [...linked]) { const n = S.nodes.get(id); if (n && n.parent) linked.add(n.parent); }
    const vis = computeVisible();
    const disp = id => standInOf(id, vis);
    const agg = new Map();
    for (const e of S.edges.values()) {
      const st = EDGE[e.kind];
      if (!st || (st.settings && !S.opts.settings)) continue;
      const a = disp(e.source), b = disp(e.target);
      if (!a || !b || a === b) continue;
      const key = `${e.kind}|${a}|${b}`;
      let v = agg.get(key);
      if (!v) agg.set(key, v = {id: key, kind: e.kind, source: a, target: b, members: []});
      v.members.push(e);
    }
    if (S.opts.structure) for (const id of vis) {
      const n = S.nodes.get(id);
      if (n.kind === "item" && n.group && vis.has(n.group) && !linked.has(id)) agg.set(`structure|${n.group}|${id}`, {id: `structure|${n.group}|${id}`, kind: "structure", source: n.group, target: id, members: []});
    }
    for (const id of vis) {                         // a lakehouse's contents: lakehouse -> schema -> table
      const n = S.nodes.get(id);
      if (n.kind === "schema") agg.set(`structure|${n.parent}|${id}`, {id: `structure|${n.parent}|${id}`, kind: "structure", source: n.parent, target: id, members: []});
      else if (isTable(n) && n.schemaNode && vis.has(n.schemaNode)) agg.set(`structure|${n.schemaNode}|${id}`, {id: `structure|${n.schemaNode}|${id}`, kind: "structure", source: n.schemaNode, target: id, members: []});
    }
    // a grey dotted line (default lakehouse, attached, environment) says nothing more once the item reads or
    // writes there, or links to it otherwise: also when that link isn't drawn (its folder is off the map)
    const ownerOf = id => { let n = S.nodes.get(id); while (n && n.kind !== "item" && n.parent) n = S.nodes.get(n.parent); return n ? n.id : id; };
    const tied = new Set();
    for (const e of S.edges.values()) {
      if (!EDGE[e.kind] || EDGE[e.kind].settings) continue;
      tied.add(`${e.source}\u0000${ownerOf(e.target)}`); tied.add(`${e.target}\u0000${ownerOf(e.source)}`);
    }
    for (const [k, e] of agg) if (EDGE[e.kind] && EDGE[e.kind].settings && tied.has(`${e.source}\u0000${e.target}`)) agg.delete(k);
    // nor any grey dotted line (default lakehouse, attached, environment) on a node with lines both in and out;
    // a link into a folder taken off the map still counts here as the line to its lakehouse it was (also from
    // what left the map with it), so taking folders off the map doesn't bring dotted lines back
    const ins = new Set(), outs = new Set();
    for (const e of agg.values()) {
      if (e.kind === "structure" || !EDGE[e.kind] || EDGE[e.kind].settings) continue;
      outs.add(e.source); ins.add(e.target);
    }
    const offTo = id => { const n = S.nodes.get(id); return isTable(n) && vis.has(n.parent) && !standInOf(id, vis) ? n.parent : null; };
    const was = id => offTo(id) || standInOf(id, vis) || (AWAY.has(id) ? id : null);
    for (const e of S.edges.values()) {
      if (!EDGE[e.kind] || EDGE[e.kind].settings || (!offTo(e.source) && !offTo(e.target))) continue;
      const a = was(e.source), b = was(e.target);
      if (a && b && a !== b) { outs.add(a); ins.add(b); }
    }
    const busy = id => ins.has(id) && outs.has(id);
    for (const [k, e] of agg) if (EDGE[e.kind] && EDGE[e.kind].settings && (busy(e.source) || busy(e.target))) agg.delete(k);
    const rank = n => n.kind === "group" ? 0 : isTable(n) ? 2 : n.kind === "schema" ? 1.5 : 1;
    const nodes = [...vis].map(id => S.nodes.get(id)).sort((a, b) => rank(a) - rank(b));
    const edges = [...agg.values()];
    const out = new Map(), inn = new Map(), adj = new Map();
    const push = (m, k, e) => { let l = m.get(k); if (!l) m.set(k, l = []); l.push(e); };
    for (const e of edges) { push(out, e.source, e); push(inn, e.target, e); push(adj, e.source, e); push(adj, e.target, e); }
    for (const n of nodes) { n.dataLinked = linked.has(n.id); if (!n.w || (n.kind === "table" && (n._cols || S.colsOnMap.has(n.id)))) size(n); }
    V = {nodes, edges, vis, out, inn, adj};
    for (const n of nodes) if (!Number.isFinite(n.x)) placeNew(n);
    if (S.sel && !vis.has(S.sel) && S.nodes.get(S.sel)?.kind !== "group") { /* keep the selection in the panel */ }
    computeActive();
    if (S.active && S.active.size > 1) S.focusIds = new Set(S.active);
    layoutStructured(heat, S.sel);
  }

  // ============================================================ first places (before the arrangement)
  function placeInitial() {
    const groups = [...S.nodes.values()].filter(n => n.kind === "group").sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
    const R = 220 + groups.length * 40;
    groups.forEach((g, i) => {
      if (Number.isFinite(g.x)) return;
      const placed = g.members.map(id => S.nodes.get(id)).filter(m => m && Number.isFinite(m.x));
      if (placed.length) { g.x = placed.reduce((s, m) => s + m.x, 0) / placed.length; g.y = placed.reduce((s, m) => s + m.y, 0) / placed.length - 60; return; }
      const a = (i / Math.max(groups.length, 1)) * Math.PI * 2 - Math.PI / 2;
      g.x = Math.cos(a) * R * 1.4; g.y = Math.sin(a) * R;
    });
    for (const g of groups) g.members.forEach((id, j) => {
      const m = S.nodes.get(id);
      if (!m || Number.isFinite(m.x)) return;
      const ring = 1 + Math.floor(j / 10), a = (j % 10) / 10 * Math.PI * 2 + ring * 0.4;
      m.x = g.x + Math.cos(a) * (110 + ring * 70); m.y = g.y + Math.sin(a) * (80 + ring * 55);
    });
  }
  function placeNew(n) {
    let a = n.parent && S.nodes.get(n.parent);
    if (!a || !Number.isFinite(a.x)) a = n.anchor && S.nodes.get(n.anchor);
    if ((!a || !Number.isFinite(a.x)) && n.group) a = S.nodes.get(n.group);
    const ang = Math.random() * Math.PI * 2, r = 70 + Math.random() * 90;
    if (a && Number.isFinite(a.x)) { n.x = a.x + Math.cos(ang) * r; n.y = a.y + Math.sin(ang) * r; }
    else { n.x = (Math.random() - 0.5) * 400; n.y = (Math.random() - 0.5) * 300; }
  }

  // ============================================================ the arrangement: the data flow, left to right
  // Everything linked is laid out in columns that follow the data flow: what comes first (sources,
  // raw files, reference data), what reads it, what that writes, and on to the semantic models and
  // reports, so every link points right (a notebook that reads and writes the same table is the one
  // exception: that link points back). Orchestrators sit before what they run. A lakehouse is a
  // column of its folders and datasets. Configuration layout 1: when its datasets come in at different
  // stages of the flow (raw files and the tables made from them, a schema per stage) it has a column at
  // each stage, each with its name on top. Configuration layout 2: a lakehouse stays one column (its
  // datasets count as the lakehouse), lakehouses only read from start on the left, a lakehouse comes after
  // the ones that feed it, and where lakehouses feed each other in a loop the one with more outputs than
  // inputs comes first; the datasets in each folder are ordered by where their links go. Within a column,
  // items are ordered so links cross as little as possible and placed level with what they link to; a
  // link that passes columns runs through a gap left for it in each, so it never crosses an item. Items
  // without links wait above, grouped like the left panel.
  let LANES = [], BOXSET = null, LINKED = new Set();   // LINKED: datasets kept by "Linked tables only"
  let ROUTES = new Map();             // a link passing columns: where it runs through them, [x, y, x, y, ...]
  let ROUTE_GEN = 0;                  // goes up whenever ROUTES changes (the links' shapes are kept until then)
  const STORE_TYPES = new Set(["Lakehouse", "Warehouse", "SQLEndpoint", "MirroredDatabase", "KQLDatabase", "SQLDatabase"]);
  const GHOST_H = 32;                 // a lakehouse's later columns: room for its name on top
  const BEND = 8;                     // the slot a passing link takes in a column
  const MARGIN = {seg: 22, node: 9, bend: 3};    // half the space between two things in a column
  const medal = n => { const t = String(n.label).toLowerCase(); return t.includes("bronze") ? 0 : t.includes("silver") ? 1 : t.includes("gold") ? 2 : 3; };
  // Eades, Lin and Smyth's order for a graph with loops: what only feeds the rest goes first, what is only
  // fed goes last, and otherwise the one whose outputs outweigh its inputs the most (w: how much a link
  // weighs). Links that point back in this order are where the loops are broken: as few and as light as it finds.
  function flowOrder(ids, out, inn, w, prefer) {
    const rest = new Set(ids), first = [], last = [];
    const deg = new Map(ids.map(id => [id, {i: 0, o: 0, sum: 0}]));        // sum: outputs minus inputs
    for (const a of ids) for (const b of out.get(a) || []) {
      if (!rest.has(b)) continue;
      const x = w(a, b), da = deg.get(a), db = deg.get(b);
      da.o++; da.sum += x; db.i++; db.sum -= x;
    }
    const take = id => {
      rest.delete(id);
      for (const b of out.get(id) || []) if (rest.has(b)) { const d = deg.get(b); d.i--; d.sum += w(id, b); }
      for (const a of inn.get(id) || []) if (rest.has(a)) { const d = deg.get(a); d.o--; d.sum -= w(a, id); }
    };
    while (rest.size) {
      for (let found = true; found;) {
        found = false;
        for (const id of [...rest]) if (rest.has(id) && !deg.get(id).o) { last.push(id); take(id); found = true; }
        for (const id of [...rest]) if (rest.has(id) && !deg.get(id).i) { first.push(id); take(id); found = true; }
      }
      if (!rest.size) break;
      let best = null;
      for (const id of rest) {
        const d = deg.get(id).sum, b = best === null ? -Infinity : deg.get(best).sum;
        if (d > b || (d === b && prefer(id, best) < 0)) best = id;
      }
      first.push(best); take(best);
    }
    return [...first, ...last.reverse()];
  }
  function layoutStructured(animate = true, anchor = null) {
    const LIT = S.focusIds && S.focusIds.size > 1 ? S.focusIds : null;   // the chain to line up, if any
    const lit = id => !!LIT && LIT.has(id);
    const nodes = V.nodes, vis = V.vis, target = new Map(), N = id => S.nodes.get(id);
    const push = (m, k, v) => { let l = m.get(k); if (!l) m.set(k, l = []); l.push(v); };
    const byName = (a, b) => numOrder(String(N(a).label), String(N(b).label)) || (a < b ? -1 : a > b ? 1 : 0);
    // the links that place things (a lakehouse's own structure and the settings lines don't)
    const links = V.edges.filter(e => e.kind !== "structure" && EDGE[e.kind] && !EDGE[e.kind].settings && e.source !== e.target);
    const linked = new Set();
    for (const e of links) { linked.add(e.source); linked.add(e.target); }
    // data stores (lakehouses, warehouses, sources outside Fabric) and what they hold
    const rowsOf = new Map(), foldersOf = new Map(), storeOfMember = new Map();
    for (const n of nodes) if (isTable(n) && vis.has(n.parent)) push(rowsOf, n.parent, n);
    for (const n of nodes) if (n.kind === "schema" && vis.has(n.parent)) push(foldersOf, n.parent, n);
    const isStore = n => rowsOf.has(n.id) || foldersOf.has(n.id) || ((n.kind === "external" || n.kind === "missing") && linked.has(n.id)) ||
      (n.kind === "item" && STORE_TYPES.has(n.type) && linked.has(n.id));
    const stores = nodes.filter(n => n.kind !== "group" && n.kind !== "schema" && !isTable(n) && isStore(n));
    const storeSet = new Set(stores.map(n => n.id));
    const membersOf = sid => [...(rowsOf.get(sid) || []), ...(foldersOf.get(sid) || [])];
    for (const st of stores) for (const m of membersOf(st.id)) storeOfMember.set(m.id, st.id);
    const inMap = nodes.filter(n => n.kind !== "group" && (storeSet.has(n.id) || storeOfMember.has(n.id) || linked.has(n.id)));
    const inG = new Set(inMap.map(n => n.id));
    const isProc = id => N(id).kind === "item" && !storeSet.has(id);

    // ---- 1. a column for everything: each link of the data flow points to a later column. In
    // configuration layout 2 a lakehouse's datasets count as the lakehouse itself, so it stays one column.
    const TOG = S.layout === 2;
    const rep = id => (TOG && storeOfMember.get(id)) || id;
    const isFlow = e => EDGE[e.kind].flow && (TOG || e.kind !== "shortcut");     // layout 1: a shortcut stays with its own lakehouse
    // two things linked both ways (a notebook reading and writing the same lakehouse or table, a notebook
    // reading the model it refreshes): the weaker way doesn't place anything, so a notebook sits before
    // what it writes and after what it reads to check
    const PRI = {write: 3, model_source: 3, report_model: 3, read: 2, run: 1, refresh: 1, shortcut: 1}, SEP = "\u0000";
    const pri = new Map(), wt = new Map(), soft = new Map();          // wt: how many links; soft: links that only keep things close
    for (const e of links) {
      if (!inG.has(e.source) || !inG.has(e.target)) continue;
      if (!isFlow(e)) {
        const d = e.kind === "maintain" ? 1 : 0;                         // maintenance sits just before what it maintains
        push(soft, e.source, {o: e.target, d}); push(soft, e.target, {o: e.source, d: -d});
        continue;
      }
      const a = rep(e.source), b = rep(e.target), k = a + SEP + b;
      if (a === b) continue;                                            // layout 2: within one lakehouse
      pri.set(k, Math.max(pri.get(k) || 0, PRI[e.kind] || 2)); wt.set(k, (wt.get(k) || 0) + 1);
    }
    const fOut = new Map(), fIn = new Map();
    for (const [k, p] of pri) {
      const [a, b] = k.split(SEP), bk = b + SEP + a, back = pri.get(bk);
      if (back !== undefined && (p < back || (TOG && p === back && wt.get(k) < wt.get(bk)))) continue;   // the weaker way
      push(fOut, a, b); push(fIn, b, a);
    }
    const flowIds = [...new Set([...fOut.keys(), ...fIn.keys()])].sort(byName);
    for (const l of fOut.values()) l.sort(byName);
    const dag = new Map(), dagIn = new Map(), L = new Map();
    let topo;
    if (TOG) {
      // layout 2: what only feeds the rest first, what is only fed last, and where things feed each other in
      // a loop, the one whose outputs outweigh its inputs the most first; the links back are left out
      topo = flowOrder(flowIds, fOut, fIn, (a, b) => wt.get(a + SEP + b) || 1, (a, b) => medal(N(a)) - medal(N(b)) || byName(a, b));
      const at = new Map(topo.map((id, i) => [id, i]));
      for (const a of topo) for (const b of fOut.get(a) || []) if (at.get(b) > at.get(a)) { push(dag, a, b); push(dagIn, b, a); }
    } else {
      // a cycle (a notebook reading and writing the same table) is broken where it closes, following the flow from its sources
      const seen = new Map();
      const dfs = root => {
        const stack = [[root, 0]]; seen.set(root, 1);
        while (stack.length) {
          const top = stack[stack.length - 1], outs = fOut.get(top[0]) || [];
          if (top[1] >= outs.length) { seen.set(top[0], 2); stack.pop(); continue; }
          const v = outs[top[1]++];
          if (seen.get(v) === 1) continue;
          push(dag, top[0], v); push(dagIn, v, top[0]);
          if (!seen.has(v)) { seen.set(v, 1); stack.push([v, 0]); }
        }
      };
      for (const id of flowIds) if (!fIn.has(id)) dfs(id);
      for (const id of flowIds.filter(id => !seen.has(id)).sort((a, b) => isProc(b) - isProc(a))) if (!seen.has(id)) dfs(id);
      const indeg = new Map();
      for (const id of flowIds) indeg.set(id, (dagIn.get(id) || []).length);
      topo = flowIds.filter(id => !indeg.get(id));
      for (let i = 0; i < topo.length; i++) for (const v of dag.get(topo[i]) || []) { indeg.set(v, indeg.get(v) - 1); if (!indeg.get(v)) topo.push(v); }
    }
    for (const u of topo) { if (!L.has(u)) L.set(u, 0); for (const v of dag.get(u) || []) L.set(v, Math.max(L.get(v) || 0, L.get(u) + 1)); }
    // a lakehouse's datasets: layout 2 keeps all of them in the lakehouse's column; layout 1 puts the ones
    // that aren't part of the flow with the rest of their lakehouse (a folder with its first datasets) and
    // the lakehouse's name at its first column
    const secOf = m => m.kind === "schema" ? folderKey(m) : rowKey(m);
    const placeStore = sid => {
      const ms = membersOf(sid);
      if (TOG) { const l = L.get(sid); if (l === undefined) return false; for (const m of ms) L.set(m.id, l); return true; }
      const count = new Map();
      for (const m of ms) if (L.has(m.id)) count.set(L.get(m.id), (count.get(L.get(m.id)) || 0) + 1);
      let d;
      for (const [l, c] of count) if (d === undefined || c > count.get(d) || (c === count.get(d) && l < d)) d = l;
      if (d === undefined) d = L.get(sid);
      if (d === undefined) return false;
      for (const r of ms) if (!L.has(r.id) && r.kind !== "schema") L.set(r.id, d);
      if (!L.has(sid)) L.set(sid, Math.min(...ms.filter(m => L.has(m.id)).map(m => L.get(m.id))));
      for (const f of ms) if (!L.has(f.id)) {
        const ls = ms.filter(r => r.kind !== "schema" && secOf(r) === secOf(f) && L.has(r.id)).map(r => L.get(r.id));
        L.set(f.id, ls.length ? Math.min(...ls) : L.get(sid));
      }
      return true;
    };
    if (TOG) for (const st of stores) placeStore(st.id);
    // where the flow leaves room: a lakehouse's datasets join the column holding more of them, and
    // notebooks and the like move next to what they link to (an orchestrator just before what it runs)
    const lo = id => (dagIn.get(id) || []).reduce((m, u) => Math.max(m, L.get(u) + 1), 0);
    const hi = id => (dag.get(id) || []).reduce((m, v) => Math.min(m, L.get(v) - 1), Infinity);
    const groups = new Map();
    for (const id of flowIds) { const s = storeOfMember.get(id) || (storeSet.has(id) && membersOf(id).length ? id : null); if (s) push(groups, s, id); }
    const cohere = () => {
      let moved = false;
      for (const list of groups.values()) {
        if (list.length < 2) continue;
        const count = new Map();
        for (const id of list) count.set(L.get(id), (count.get(L.get(id)) || 0) + 1);
        for (const id of list) {
          const cur = L.get(id), a = lo(id), b = hi(id), k = count.get(cur);
          let best = cur, bc = 0;
          for (const [l, c] of count) if (l !== cur && l >= a && l <= b && c >= k && (c > bc || (c === bc && Math.abs(l - cur) < Math.abs(best - cur)))) { best = l; bc = c; }
          if (best === cur) continue;
          if (k === 1) count.delete(cur); else count.set(cur, k - 1);
          count.set(best, count.get(best) + 1); L.set(id, best); moved = true;
        }
      }
      return moved;
    };
    const procs = topo.filter(isProc);
    const settle = list => {
      let moved = false;
      for (const id of list) {
        const a = lo(id), b = hi(id), cur = L.get(id);
        if (a >= b) continue;
        const want = [];
        for (const u of dagIn.get(id) || []) want.push(L.get(u) + 1);
        for (const v of dag.get(id) || []) want.push(L.get(v) - 1);
        for (const s of soft.get(id) || []) if (L.has(s.o)) want.push(L.get(s.o) - s.d);
        if (!want.length) continue;
        want.sort((x, y) => x - y);
        const m = clamp(clamp(cur, want[(want.length - 1) >> 1], want[want.length >> 1]), a, b);
        if (m !== cur) { L.set(id, m); moved = true; }
      }
      return moved;
    };
    for (let i = 0; i < 8; i++) if (!(cohere() | settle(i % 2 ? procs.slice().reverse() : procs))) break;
    // what isn't part of the flow: with its lakehouse, or next to what it links to
    for (const st of stores) placeStore(st.id);
    const viaSoft = id => {
      const want = (soft.get(id) || []).filter(s => L.has(s.o)).map(s => L.get(s.o) - s.d).sort((a, b) => a - b);
      return want.length ? want[(want.length - 1) >> 1] : undefined;
    };
    const nearLinked = () => {
      for (let pass = 0; pass < 2; pass++) for (const n of inMap) if (!L.has(n.id) && !storeOfMember.has(n.id)) {
        const l = viaSoft(n.id);
        if (l !== undefined) { L.set(n.id, l); if (storeSet.has(n.id)) placeStore(n.id); }
      }
    };
    nearLinked();
    // lakehouses nothing links to yet: after the rest, bronze to gold (and what links only to them with them)
    let maxL = -1;
    for (const l of L.values()) maxL = Math.max(maxL, l);
    const later = st => { L.set(st.id, maxL + 1 + medal(st)); placeStore(st.id); };
    for (const st of stores) if (!L.has(st.id) && membersOf(st.id).length) later(st);
    nearLinked();
    for (const st of stores) if (!L.has(st.id)) later(st);
    for (const n of inMap) if (!L.has(n.id)) { const l = viaSoft(n.id); L.set(n.id, l !== undefined ? l : maxL + 1); }
    const used = [...new Set(L.values())].sort((a, b) => a - b), at = new Map(used.map((l, i) => [l, i]));
    for (const [id, l] of L) L.set(id, at.get(l));

    // ---- 2. what each column holds: a lakehouse's datasets at that stage under its name, or one item
    // port: where a link meets an item, by the item's id: its unit (u) and how far down in it (h, its hook)
    const units = [], unitOf = new Map(), port = new Map();
    const addUnit = u => { units.push(u); for (const id of u.ports.keys()) { unitOf.set(id, u); port.set(id, {u, h: 0}); } return u; };
    const storeLabelW = n => n.kind === "item" && n.type === "Lakehouse" ? measure(n.label, F.lake) + 70 : measure(n.label, F.item) + 60;
    const rowW = r => r._cols ? r.w + 20 : measure(r.label, F.small) + 52;
    // a lakehouse's column top down: its name (or room for it on a later column), then each folder (its
    // node or heading) with its datasets; worked out again when the datasets change order
    const fillSeg = u => {
      const {lane, store: st, ports} = u;
      ports.clear(); lane.rows = []; lane.sections = [];
      let y = lane.ghost ? GHOST_H : st.h + 16;
      if (!lane.ghost) ports.set(st.id, st.h / 2);
      for (const sc of u.secs) {
        if (sc.node) { ports.set(sc.node.id, y + sc.node.h / 2); y += sc.node.h + 8; lane.sections.push({node: sc.node.id}); }
        else if (u.heads && sc.rows.length) { lane.sections.push({label: sc.key === "~Files" ? "Files" : sc.key, first: sc.rows[0].id}); y += 22; }
        for (const r of sc.rows) { ports.set(r.id, y + r.h / 2); lane.rows.push(r.id); y += r.h + 6; }
      }
      const ids = [...ports.keys()];
      lane.anchor = ids[0]; lane.lead = ports.get(ids[0]) - N(ids[0]).h / 2;
      u.h = Math.max(...ids.map(id => ports.get(id) + N(id).h / 2));
    };
    LANES = [];
    for (const st of stores) {
      const byL = new Map(), headL = L.get(st.id);
      for (const m of membersOf(st.id)) push(byL, L.get(m.id), m);
      if (!byL.has(headL)) byL.set(headL, []);
      let more = 0;
      for (const [l, list] of [...byL].sort((a, b) => a[0] - b[0])) {
        // okey: what your move of this column is kept under (the lakehouse's own column: the lakehouse)
        const head = l === headL, lane = {id: st.id, key: `${st.id}@${l}`, okey: head ? st.id : `${st.id}#${++more}`, ghost: !head, rows: [], sections: [], anchor: null, lead: 0};
        let w = head ? storeLabelW(st) : measure(st.label, F.item) + 60;
        const secs = new Map(), fnode = new Map();
        for (const m of list) {
          if (m.kind === "schema") { fnode.set(folderKey(m), m); if (!secs.has(folderKey(m))) secs.set(folderKey(m), []); }
          else push(secs, rowKey(m), m);
        }
        const secLit = k => LIT && (secs.get(k).some(r => LIT.has(r.id)) || (fnode.has(k) && LIT.has(fnode.get(k).id))) ? 0 : 1;
        const man = S.secOrder.get(st.id), mi = k => { const i = man ? man.indexOf(k) : -1; return i < 0 ? 1e9 : i; };   // folders you moved
        const md = k => TOG ? medal({label: k}) : 0;                     // layout 2: schemas bronze, silver, gold in that order
        const order = [...secs.keys()].sort((a, b) => mi(a) - mi(b) || secLit(a) - secLit(b) || (a === "~Files") - (b === "~Files") || md(a) - md(b) || a.localeCompare(b));
        const heads = order.length > 1 || (order.length === 1 && order[0] !== "Tables") || order.some(k => fnode.has(k));
        const secList = order.map(k => {
          const ro = S.rowOrder.get(`${st.id}|${k}`), ri = r => { const i = ro ? ro.indexOf(r.id) : -1; return i < 0 ? 1e9 : i; };   // datasets you moved
          const rows = secs.get(k).sort((a, b) => ri(a) - ri(b) || (LIT ? LIT.has(b.id) - LIT.has(a.id) : 0) || byLabel(a, b));
          for (const r of rows) { r.h = r._cols ? r.h : 24; w = Math.max(w, rowW(r)); }
          return {key: k, node: fnode.get(k) || null, rows, fixed: !!ro};
        });
        const u = {kind: "seg", layer: l, w: clamp(w, 190, 380), h: 0, ports: new Map(), lane, store: st, secs: secList, heads, rank: medal(st), name: String(st.label)};
        fillSeg(u);
        u.lit = [...u.ports.keys()].some(lit);
        LANES.push(lane);
        addUnit(u);
      }
    }
    for (const n of inMap) if (!storeSet.has(n.id) && !storeOfMember.has(n.id))
      addUnit({kind: "node", layer: L.get(n.id), w: n.w, h: n.h, ports: new Map([[n.id, n.h / 2]]), lit: lit(n.id), rank: 3, name: String(n.label)});
    // a link passing columns gets a slot (a bend) in each of them
    const pairs = [], bends = [];      // pairs: links between neighbouring columns, the left end first
    let nb = 0;
    for (const e of links) {
      const ua = unitOf.get(e.source), ub = unitOf.get(e.target);
      if (!ua || !ub || ua.layer === ub.layer) continue;
      const fwd = ua.layer < ub.layer, [p, q] = fwd ? [e.source, e.target] : [e.target, e.source], ids = [];
      let prev = p;
      for (let l = Math.min(ua.layer, ub.layer) + 1; l < Math.max(ua.layer, ub.layer); l++) {
        const id = `~bend${nb++}`;
        addUnit({kind: "bend", layer: l, w: 0, h: BEND, ports: new Map([[id, BEND / 2]]), lit: lit(e.source) && lit(e.target), rank: 3, name: ""});
        pairs.push([prev, id]); ids.push(id); prev = id;
      }
      pairs.push([prev, q]);
      if (ids.length) bends.push({e, ids, fwd});
    }

    // ---- 3. the order within each column: as few crossings as can be found, the highlighted chain on top
    const cols = [];
    for (const u of units) (cols[u.layer] || (cols[u.layer] = [])).push(u);
    for (let l = 0; l < cols.length; l++) if (!cols[l]) cols[l] = [];
    // the hook: where a link meets an item, its middle (a table showing its columns: its name)
    const setHooks = u => { for (const [id, off] of u.ports) { const n = u.kind === "bend" ? null : N(id); port.get(id).h = off - (n && n._cols ? n.h / 2 - 12 : 0); } };
    for (const u of units) setHooks(u);
    // left / right: for each item, its links to the column before and after (own: its end of the link, a: the
    // port there, b: the port at the other end); portL / portR: the same for each end of a link
    const left = new Map(), right = new Map(), byCol = new Map(), portL = new Map(), portR = new Map();
    for (const pr of pairs) {
      const ua = unitOf.get(pr[0]), ub = unitOf.get(pr[1]), pa = port.get(pr[0]), pb = port.get(pr[1]);
      push(right, ua, {own: pr[0], id: pr[1], a: pa, b: pb}); push(left, ub, {own: pr[1], id: pr[0], a: pb, b: pa}); push(byCol, ua.layer, {pa, pb});
      push(portR, pr[0], pr[1]); push(portL, pr[1], pr[0]);
    }
    const portY = id => { const r = port.get(id); return r.u.top + r.h; };
    const gapOf = (a, b) => MARGIN[a.kind] + MARGIN[b.kind];
    const pack = list => { let y = 0; list.forEach((u, i) => { u.top = y; y += u.h + (i + 1 < list.length ? gapOf(u, list[i + 1]) : 0); }); };
    // an item linked only to something in its own column (a SQL endpoint to its lakehouse) stays right under it
    const sat = new Map();
    for (const u of units) {
      if (u.kind === "bend" || left.has(u) || right.has(u) || u.ports.size > 1) continue;     // never a lakehouse's column of datasets
      for (const id of u.ports.keys()) {
        const s = (soft.get(id) || []).map(s => unitOf.get(s.o)).find(v => v && v !== u && v.layer === u.layer && sat.get(v) !== u);
        if (s) { sat.set(u, s); break; }
      }
    }
    const rootOf = u => { let p = u; for (let i = 0; i < 8 && sat.has(p); i++) p = sat.get(p); return p; };
    const satsOf = new Map();
    for (const s of sat.keys()) push(satsOf, rootOf(s), s);
    const glue = list => {
      if (!sat.size) return;
      const out = [];
      for (const u of list) if (!sat.has(u)) { out.push(u); for (const s of satsOf.get(u) || []) out.push(s); }
      if (out.length < list.length) for (const s of list) if (!out.includes(s)) out.push(s);   // a ring of them: as they come
      list.splice(0, list.length, ...out);
    };
    // items linked to each other form a group; each column holds the groups one after the other,
    // the highlighted one (else the biggest) first
    const near = new Map(), grp = new Map(), sizes = [], lits = [];
    for (const [a, b] of pairs) { const ua = unitOf.get(a), ub = unitOf.get(b); push(near, ua, ub); push(near, ub, ua); }
    for (const [s, p] of sat) { push(near, s, p); push(near, p, s); }
    for (const u of units) {
      if (grp.has(u)) continue;
      const g = sizes.length, q = [u];
      let size = 0, on = false;
      grp.set(u, g);
      for (let i = 0; i < q.length; i++) {
        const v = q[i];
        if (v.kind !== "bend") size++;
        on = on || v.lit;
        for (const w of near.get(v) || []) if (!grp.has(w)) { grp.set(w, g); q.push(w); }
      }
      sizes.push(size); lits.push(on);
    }
    const gOrder = sizes.map((_, g) => g).sort((a, b) => lits[b] - lits[a] || sizes[b] - sizes[a] || a - b), gRank = new Map(gOrder.map((g, i) => [g, i]));
    for (const u of units) u.g = gRank.get(grp.get(u));
    const KIND = {seg: 0, node: 1, bend: 2};
    for (const list of cols) {
      list.sort((a, b) => a.g - b.g || b.lit - a.lit || KIND[a.kind] - KIND[b.kind] || a.rank - b.rank || numOrder(a.name, b.name));
      glue(list); pack(list);
    }
    const centre = (u, side) => {
      const l = side.get(u);
      if (!l) return u.top + u.h / 2;
      let s = 0;
      for (const p of l) s += p.b.u.top + p.b.h - p.a.h;
      return s / l.length + u.h / 2;
    };
    const sortCol = (list, side) => {
      list.forEach((u, i) => { u.centre = centre(u, side) + i * 1e-6; });
      list.sort((a, b) => a.g - b.g || b.lit - a.lit || a.centre - b.centre);
      glue(list); pack(list);
    };
    // configuration layout 2: inside a lakehouse, the datasets of each folder follow where their links go
    // too (highlighted ones first; a folder you put in order yourself keeps it)
    const segs = TOG ? units.filter(u => u.kind === "seg" && u.secs.some(sc => !sc.fixed && sc.rows.length > 1)) : [];
    for (const u of segs) u.sortable = true;
    const sortRows = (u, side) => {
      let moved = false;
      for (const sc of u.secs) {
        if (sc.fixed || sc.rows.length < 2) continue;
        const at = new Map();
        for (const r of sc.rows) { const o = side.get(r.id); at.set(r, o ? o.reduce((t, id) => t + portY(id), 0) / o.length : portY(r.id)); }
        const was = sc.rows.slice();
        sc.rows.sort((a, b) => lit(b.id) - lit(a.id) || at.get(a) - at.get(b));
        moved = moved || sc.rows.some((r, i) => r !== was[i]);
      }
      if (moved) { fillSeg(u); setHooks(u); }
    };
    const sweep = (l, side, ports) => { for (const u of cols[l]) if (u.sortable) sortRows(u, ports); sortCol(cols[l], side); };
    const inversions = a => {
      let n = 0;
      const tmp = new Array(a.length);
      for (let w = 1; w < a.length; w *= 2) for (let s = 0; s < a.length; s += 2 * w) {
        const mid = Math.min(s + w, a.length), end = Math.min(s + 2 * w, a.length);
        let i = s, j = mid, k = s;
        while (i < mid && j < end) { if (a[j] < a[i]) { n += mid - i; tmp[k++] = a[j++]; } else tmp[k++] = a[i++]; }
        while (i < mid) tmp[k++] = a[i++];
        while (j < end) tmp[k++] = a[j++];
        for (let t = s; t < end; t++) a[t] = tmp[t];
      }
      return n;
    };
    const crossings = () => {
      let n = 0;
      for (const list of byCol.values()) n += inversions(list.map(({pa, pb}) => [pa.u.top + pa.h, pb.u.top + pb.h]).sort((p, q) => p[0] - q[0] || p[1] - q[1]).map(p => p[1]));
      return n;
    };
    const snap = () => ({cols: cols.map(l => l.slice()), rows: segs.map(u => u.secs.map(sc => sc.rows.slice()))});
    let best = snap(), fewest = crossings();
    for (let it = 0; it < 12 && fewest > 0; it++) {
      if (it % 2 === 0) for (let l = 1; l < cols.length; l++) sweep(l, left, portL);
      else for (let l = cols.length - 2; l >= 0; l--) sweep(l, right, portR);
      const c = crossings();
      if (c < fewest) { fewest = c; best = snap(); }
    }
    for (let l = 0; l < cols.length; l++) { cols[l] = best.cols[l]; pack(cols[l]); }
    segs.forEach((u, i) => { u.secs.forEach((sc, j) => { sc.rows = best.rows[i][j]; }); fillSeg(u); setHooks(u); });
    // then neighbours in a column swap places wherever that crosses fewer links
    if (pairs.length < 8000) {
      const ys = (u, side) => (side.get(u) || []).map(p => p.b.u.top + p.b.h);
      const above = (A, B) => { let n = 0; for (const a of A) for (const b of B) if (a > b) n++; return n; };
      for (let pass = 0, swapped = true; swapped && pass < 6; pass++) {
        swapped = false;
        for (const list of cols) {
          for (let i = 0; i + 1 < list.length; i++) {
            const u = list[i], v = list[i + 1];
            if (sat.has(u) || sat.has(v) || u.lit !== v.lit || u.g !== v.g) continue;
            const ul = ys(u, left), ur = ys(u, right), vl = ys(v, left), vr = ys(v, right);
            if (above(ul, vl) + above(ur, vr) > above(vl, ul) + above(vr, ur)) { list[i] = v; list[i + 1] = u; swapped = true; }
          }
          glue(list); pack(list);
        }
      }
    }

    // ---- 4. heights: level with what they link to, in order, without overlapping (a weighted
    // least-squares fit under the spacing, solved column by column by pooling adjacent violators),
    // each group on its own; then the groups are stacked as close as they fit, column by column
    const settleCol = (list, sides) => {
      let blocks = [], acc = 0;
      const flush = () => { for (const b of blocks) for (let i = b.from; i <= b.to; i++) list[i].top = b.s / b.w + list[i]._c; blocks = []; };
      list.forEach((u, i) => {
        if (i && u.g !== list[i - 1].g) flush();
        let s = 0, n = 0;
        for (const side of sides) for (const p of side.get(u) || []) { s += p.b.u.top + p.b.h - p.a.h; n++; }
        const d = n ? s / n : u.top, w = n || 0.05;
        u._c = acc;
        let b = {w, s: w * (d - acc), from: i, to: i};
        if (sat.has(u) && blocks.length) { const p = blocks.pop(); b = {w: p.w + b.w, s: p.s + b.s, from: p.from, to: b.to}; }   // right under what it belongs to
        while (blocks.length && blocks[blocks.length - 1].s / blocks[blocks.length - 1].w >= b.s / b.w) {
          const p = blocks.pop();
          b = {w: p.w + b.w, s: p.s + b.s, from: p.from, to: b.to};
        }
        blocks.push(b);
        acc += u.h + (i + 1 < list.length ? gapOf(u, list[i + 1]) : 0);
      });
      flush();
    };
    for (let it = 0; it < 10; it++) {
      const down = it % 2 === 0, sides = it >= 6 ? [left, right] : [down ? left : right];
      for (let k = 0; k < cols.length; k++) settleCol(cols[down ? k : cols.length - 1 - k], sides);
    }
    const inGroup = new Map(), sky = new Map();       // sky: how far down each column is taken
    for (const u of units) push(inGroup, u.g, u);
    for (let g = 0; g < gOrder.length; g++) {
      const list = inGroup.get(g) || [];
      let shift = -Infinity;
      for (const u of list) if (sky.has(u.layer)) shift = Math.max(shift, sky.get(u.layer) + MARGIN[u.kind] + 30 - u.top);
      if (shift === -Infinity) shift = -Math.min(...list.map(u => u.top));   // shares no column with the ones before: on top
      for (const u of list) u.top += shift;
      for (const u of list) sky.set(u.layer, Math.max(sky.has(u.layer) ? sky.get(u.layer) : -Infinity, u.top + u.h + MARGIN[u.kind]));
    }
    let minTop = Infinity;
    for (const u of units) minTop = Math.min(minTop, u.top);
    if (Number.isFinite(minTop)) for (const u of units) u.top -= minTop;

    // ---- 5. the columns side by side, further apart where links cross the gap steeply
    const segW = cols.map(list => list.reduce((m, u) => u.kind === "seg" ? Math.max(m, u.w) : m, 0));
    const colW = cols.map((list, l) => list.reduce((m, u) => Math.max(m, u.kind === "seg" ? segW[l] : u.w), 0));
    const steep = cols.map(() => 0);
    for (const [a, b] of pairs) { const l = unitOf.get(a).layer; steep[l] = Math.max(steep[l], Math.abs(portY(a) - portY(b))); }
    const X = [];
    let x = 0;
    for (let l = 0; l < cols.length; l++) { if (l) x += clamp(80 + steep[l - 1] * 0.12, 120, 240); X.push(x + colW[l] / 2); x += colW[l]; }
    for (const u of units) {
      if (u.kind === "bend") continue;
      if (u.kind === "seg") for (const id of u.ports.keys()) N(id).w = id === u.store.id ? segW[u.layer] : segW[u.layer] - 20;
      for (const [id, off] of u.ports) target.set(id, [X[u.layer], u.top + off]);
    }
    const routes = new Map();
    for (const {e, ids, fwd} of bends) {
      const pts = [];
      for (const id of ids) { const u = unitOf.get(id), y = u.top + BEND / 2, hw = colW[u.layer] / 2; pts.push(X[u.layer] - hw, y, X[u.layer] + hw, y); }
      if (fwd) { routes.set(e.id, pts); continue; }
      const back = [];
      for (let i = pts.length - 2; i >= 0; i -= 2) back.push(pts[i], pts[i + 1]);
      routes.set(e.id, back);
    }

    // what isn't linked: grouped (like the left panel) in a band above
    const rest = nodes.filter(n => !target.has(n.id) && n.kind !== "group" && n.kind !== "schema" && !isTable(n));
    const blocks = new Map();
    for (const g of nodes.filter(n => n.kind === "group").sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))) blocks.set(g.id, {head: g, list: []});
    for (const n of rest) { const k = n.group && blocks.has(n.group) ? n.group : "~other"; if (!blocks.has(k)) blocks.set(k, {head: null, list: []}); blocks.get(k).list.push(n); }
    const width = Math.max(x, 900);
    let bx = 0, by = 0, rowH = 0;
    const placed = [];
    for (const b of blocks.values()) {
      b.list.sort(byLabel);
      const bw = Math.max(b.head ? b.head.w : 0, ...b.list.map(n => n.w || 120));
      const bh = (b.head ? b.head.h + 12 : 0) + b.list.reduce((t, n) => t + n.h + 10, 0);
      if (bx > 0 && bx + bw > width) { bx = 0; by += rowH + 36; rowH = 0; }
      placed.push({b, bx, by, bw});
      bx += bw + 36; rowH = Math.max(rowH, bh);
    }
    const bandH = by + rowH;
    for (const {b, bx: x0, by: y0, bw} of placed) {
      let y = y0 - bandH - 110;
      if (b.head) { target.set(b.head.id, [x0 + bw / 2, y + b.head.h / 2]); y += b.head.h + 12; }
      for (const n of b.list) { target.set(n.id, [x0 + bw / 2, y + n.h / 2]); y += n.h + 10; }
    }
    // the user's own moves (in this layout), kept relative to this arrangement (moving a lakehouse carries its column)
    const off = moves();
    if (off.size) {
      const laneOf = new Map();
      for (const lane of LANES) { for (const id of lane.rows) laneOf.set(id, lane.okey); for (const sc of lane.sections) if (sc.node) laneOf.set(sc.node, lane.okey); }
      for (const [id, pos] of target) {
        const own = laneOf.has(id) ? null : off.get(id), lane = laneOf.has(id) ? off.get(laneOf.get(id)) : null;   // datasets and folders stay in their column
        const dx = (own ? own.dx : 0) + (lane ? lane.dx : 0), dy = (own ? own.dy : 0) + (lane ? lane.dy : 0);
        if (dx || dy) target.set(id, [pos[0] + dx, pos[1] + dy]);
      }
    }
    if (S.opts.snap) keepApart(target);
    moveTo(target, animate, anchor, routes);
  }
  // Nothing overlaps on the map. Each column of a lakehouse (its name, folders and the tables not
  // moved on their own) is one block, everything else a block of its own. Blocks the user moved are
  // placed last and nudged up or down to the nearest free spot; the tidy arrangement itself stays.
  function keepApart(target) {
    const GAP = 12, PAD = 10, laneOf = new Map(), keyOf = new Map(), blocks = new Map();
    for (const lane of LANES) for (const id of [...(lane.ghost ? [] : [lane.id]), ...lane.sections.filter(sc => sc.node).map(sc => sc.node), ...lane.rows]) { laneOf.set(id, lane.okey); keyOf.set(id, lane.key); }
    for (const [id, pos] of target) {
      const n = S.nodes.get(id);
      if (!n || !V.vis.has(id) || !n.w) continue;
      const key = keyOf.get(id) || id, pad = keyOf.has(id) ? PAD : 0;
      let b = blocks.get(key);
      if (!b) blocks.set(key, b = {ids: [], x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity});
      b.ids.push(id);
      b.x0 = Math.min(b.x0, pos[0] - n.w / 2 - pad); b.x1 = Math.max(b.x1, pos[0] + n.w / 2 + pad);
      b.y0 = Math.min(b.y0, pos[1] - n.h / 2 - pad); b.y1 = Math.max(b.y1, pos[1] + n.h / 2 + pad);
    }
    for (const lane of LANES) {                     // a lakehouse's later column: its name on top is part of it
      const b = lane.ghost && blocks.get(lane.key), a = target.get(lane.anchor), n = S.nodes.get(lane.anchor);
      if (b && a && n) b.y0 = Math.min(b.y0, a[1] - n.h / 2 - lane.lead - PAD);
    }
    const off = moves(), moved = b => b.ids.some(id => off.has(id) || (laneOf.has(id) && off.has(laneOf.get(id))));
    const byY = (a, b) => a.y0 - b.y0, list = [...blocks.values()];
    // Who keeps its place when two would overlap: what you clicked (pinned, selected), then what you just
    // dropped, then the highlighted chain, then the tidy arrangement, then items you moved earlier. The
    // others step aside to the nearest free spot.
    const mine = new Set([S.pinned, S.sel, ...S.multi].filter(Boolean)), lit = S.active;
    const rank = b => b.ids.some(id => mine.has(id)) ? 0 : b.ids.some(id => S.lastDropped.has(id)) ? 1
      : lit && b.ids.some(id => lit.has(id)) ? 2 : moved(b) ? 4 : 3;
    const order = list.sort((a, b) => rank(a) - rank(b) || byY(a, b)), placed = [];
    const hit = (a, b) => a.x0 < b.x1 + GAP && b.x0 < a.x1 + GAP && a.y0 < b.y1 + GAP && b.y0 < a.y1 + GAP;
    // the placed blocks by stretches of x: two blocks only meet when their x ranges do, so a spot is checked against those
    const BW = 400, byX = new Map();
    const free = (b, dy) => {
      const r = {x0: b.x0, x1: b.x1, y0: b.y0 + dy, y1: b.y1 + dy};
      for (let c = Math.floor((b.x0 - GAP) / BW), c1 = Math.floor((b.x1 + GAP) / BW); c <= c1; c++) {
        const l = byX.get(c);
        if (l) for (const p of l) if (hit(r, p)) return false;
      }
      return true;
    };
    for (const b of order) {
      let dy = 0;
      if (!free(b, 0)) {
        const cands = placed.flatMap(p => [p.y1 + GAP - b.y0 + 1, p.y0 - GAP - b.y1 - 1]).sort((a, c) => Math.abs(a) - Math.abs(c));
        dy = cands.find(c => free(b, c));
        if (dy === undefined) dy = Math.max(...placed.map(p => p.y1)) + GAP - b.y0 + 1;
      }
      if (dy) for (const id of b.ids) { const pos = target.get(id); target.set(id, [pos[0], pos[1] + dy]); }
      const p = {x0: b.x0, x1: b.x1, y0: b.y0 + dy, y1: b.y1 + dy};
      placed.push(p);
      for (let c = Math.floor(p.x0 / BW), c1 = Math.floor(p.x1 / BW); c <= c1; c++) { let l = byX.get(c); if (!l) byX.set(c, l = []); l.push(p); }
    }
  }
  // While dragging: snap the item into line with a nearby one (centres or edges
  // within 8 pixels) and return the guide lines to draw. Alt held down: no snapping.
  function snapDrag(pr, kx, ky) {
    const n = pr.node, own = [...pr.movers, ...pr.followers].find(g => g.m === n);
    if (!own) return {sx: 0, sy: 0, guides: []};
    const px = own.ox + kx, py = own.oy + ky, T = 8 / S.view.k, moving = new Set([...pr.movers, ...pr.followers].map(g => g.m.id));
    let bx = null, by = null;
    const tryX = (x, line, o) => { const d = x - px; if (Math.abs(d) <= T && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = {d, line, o}; };
    const tryY = (y, line, o) => { const d = y - py; if (Math.abs(d) <= T && (!by || Math.abs(d) < Math.abs(by.d))) by = {d, line, o}; };
    for (const o of V.nodes) {
      if (moving.has(o.id) || o.kind === "group" || !Number.isFinite(o.x)) continue;
      tryX(o.x, o.x, o); tryX(o.x - o.w / 2 + n.w / 2, o.x - o.w / 2, o); tryX(o.x + o.w / 2 - n.w / 2, o.x + o.w / 2, o);
      tryY(o.y, o.y, o); tryY(o.y - o.h / 2 + n.h / 2, o.y - o.h / 2, o); tryY(o.y + o.h / 2 - n.h / 2, o.y + o.h / 2, o);
    }
    const sx = bx ? bx.d : 0, sy = by ? by.d : 0, guides = [];
    if (bx) guides.push({x: bx.line, y0: Math.min(py + sy - n.h / 2, bx.o.y - bx.o.h / 2) - 8, y1: Math.max(py + sy + n.h / 2, bx.o.y + bx.o.h / 2) + 8});
    if (by) guides.push({y: by.line, x0: Math.min(px + sx - n.w / 2, by.o.x - by.o.w / 2) - 8, x1: Math.max(px + sx + n.w / 2, by.o.x + by.o.w / 2) + 8});
    return {sx, sy, guides};
  }
  function moveTo(target, animate, anchor = null, routes = null) {
    // keep the anchor (the item just clicked) where it is on screen while everything else moves
    const a = anchor && S.nodes.get(anchor);
    if (a && target.has(anchor) && Number.isFinite(a.x)) {
      const [tx, ty] = target.get(anchor), k = S.view.k;
      if (Math.abs(tx - a.x) + Math.abs(ty - a.y) > 1) goTo({k, x: S.view.x - (tx - a.x) * k, y: S.view.y - (ty - a.y) * k}, animate && !REDUCED);
    }
    if (!animate || REDUCED) {
      for (const [id, [x, y]] of target) { const n = S.nodes.get(id); if (n) { n.x = x; n.y = y; } }
      if (routes) { ROUTES = routes; ROUTE_GEN++; }
      S.tween = null; requestDraw(); return;
    }
    // a link's bends move with it; new ones start on the line between where its ends are now
    const paths = [];
    if (routes) {
      const ends = new Map(V.edges.map(e => [e.id, e]));
      for (const [id, to] of routes) {
        let from = ROUTES.get(id);
        if (!from || from.length !== to.length) {
          const e = ends.get(id), s = e && S.nodes.get(e.source), t = e && S.nodes.get(e.target), m = to.length / 2;
          from = to.slice();
          if (s && t && Number.isFinite(s.x) && Number.isFinite(t.x))
            for (let i = 0; i < m; i++) { const u = (i + 1) / (m + 1); from[2 * i] = s.x + (t.x - s.x) * u; from[2 * i + 1] = s.y + (t.y - s.y) * u; }
        }
        paths.push({id, from: from.slice(), to});
      }
      ROUTES = new Map(paths.map(p => [p.id, p.from.slice()])); ROUTE_GEN++;
    }
    const items = [];
    for (const [id, [x, y]] of target) {
      const n = S.nodes.get(id);
      if (!n) continue;
      if (!Number.isFinite(n.x)) { n.x = x; n.y = y; continue; }
      items.push({n, x0: n.x, y0: n.y, x1: x, y1: y});
    }
    S.tween = {t0: performance.now(), dur: 420, items, paths};
    requestDraw();
  }
  function stepTween(now) {
    const tw = S.tween, p = Math.min(1, Math.max(0, (now - tw.t0) / tw.dur)), e = 1 - Math.pow(1 - p, 3);
    for (const it of tw.items) { it.n.x = it.x0 + (it.x1 - it.x0) * e; it.n.y = it.y0 + (it.y1 - it.y0) * e; }
    for (const r of tw.paths) { const cur = ROUTES.get(r.id); if (cur) for (let i = 0; i < cur.length; i++) cur[i] = r.from[i] + (r.to[i] - r.from[i]) * e; }
    if (tw.paths.length) ROUTE_GEN++;
    if (p >= 1) S.tween = null;
  }
  // where a lakehouse's column starts (its name, or the room for it), from the first item in it
  function laneTop(lane) {
    const a = S.nodes.get(lane.anchor);
    if (!a) return NaN;
    const pr = S.press, g = pr && pr.slot && [...pr.movers, ...pr.followers].find(m => m.m === a);   // being moved within the column
    return (g ? g.oy : a.y) - a.h / 2 - lane.lead;
  }
  // what a lakehouse's column holds on the map, in order: the lakehouse (not for a later column), its datasets, its folders
  function laneParts(lane, f) {
    const take = id => { const n = S.nodes.get(id); return !!n && V.vis.has(id) && f(n) === true; };
    if (!lane.ghost && take(lane.id)) return true;
    for (const id of lane.rows) if (take(id)) return true;
    for (const sc of lane.sections) if (sc.node && take(sc.node)) return true;
    return false;
  }
  // the box around a lakehouse's column; a later column's name on top (pill). Worked out once per drawn frame.
  function laneBox(lane) {
    if (DRAWING && lane._boxAt === FRAME) return lane._box;
    const box = laneBoxNow(lane);
    if (DRAWING) { lane._boxAt = FRAME; lane._box = box; }
    return box;
  }
  function laneBoxNow(lane) {
    const head = S.nodes.get(lane.id);
    if (!head || !V.vis.has(lane.id)) return null;
    let x0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    laneParts(lane, n => { x0 = Math.min(x0, n.x - n.w / 2); x1 = Math.max(x1, n.x + n.w / 2); y1 = Math.max(y1, n.y + n.h / 2); });
    if (x0 === Infinity) return null;
    if (lane.ghost) { x0 -= 10; x1 += 10; }                     // as wide as the lakehouse's own name
    const y0 = lane.ghost ? laneTop(lane) : head.y - head.h / 2;
    return {head, x0, x1, y0, y1, pill: lane.ghost ? {x0, x1, y0, y1: y0 + 24} : null};
  }
  function drawLanes(act) {
    for (const lane of LANES) {
      const box = laneBox(lane);
      if (!box) continue;
      const {head, x0, x1, y0, y1} = box, col = lakeColor(head), lit = !act || laneParts(lane, n => act.has(n.id));
      lane.lit = lit;
      if (!inSeen(x0 - 12, y0 - 12, x1 + 12, y1 + 14)) continue;
      ctx.beginPath(); rr(x0 - 12, y0 - 12, x1 - x0 + 24, y1 - y0 + 26, 10);
      ctx.fillStyle = rgba(col, S.opts.areas ? (lit ? C.areaFill : C.areaFill * 0.35) : 0.02); ctx.fill();
      ctx.lineWidth = 1.2; ctx.strokeStyle = rgba(col, lit ? 0.6 : 0.2); ctx.stroke();
      if (lane.ghost) {                                            // a later column of the lakehouse: its name again on top
        const on = S.hover === head.id || isSel(head.id);
        ctx.globalAlpha = lit ? 1 : 0.35;
        ctx.beginPath(); rr(x0, y0, x1 - x0, 24, 12);
        fillTinted(col, 0.16);
        ctx.lineWidth = on ? 2 : 1.1; ctx.strokeStyle = on ? C.read : rgba(col, 0.9); ctx.stroke();
        if (S.view.k >= 0.5) {
          ctx.font = F.pill; ctx.fillStyle = C.ink2; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(fitText(head.label, x1 - x0 - 24, F.pill), (x0 + x1) / 2, y0 + 12.5);
        }
        ctx.globalAlpha = 1;
      }
      if (S.view.k >= 0.42) {
        ctx.font = F.head; ctx.fillStyle = C.ink2; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        for (const sc of lane.sections) {
          const f = sc.first && S.nodes.get(sc.first);
          if (f && V.vis.has(f.id)) ctx.fillText(sc.label, f.x - f.w / 2 + 2, f.y - f.h / 2 - 9);
        }
      }
    }
  }

  // ============================================================ drawing
  // Only what shows in the window is drawn (SEEN, in map coordinates, with room for halos and badges),
  // and what doesn't change between frames is kept: text widths, shortened names, colours, link shapes.
  const canvas = $("#sheet"), ctx = canvas.getContext("2d");
  let W = 0, H = 0, DPR = 1, frameReq = 0;
  let FRAME = 0, DRAWING = false, BUSY_SHOWN = false;      // BUSY_SHOWN: an item being read is in sight (its outline moves)
  const SEEN = {x0: 0, y0: 0, x1: 0, y1: 0};
  const inSeen = (x0, y0, x1, y1) => x1 >= SEEN.x0 && x0 <= SEEN.x1 && y1 >= SEEN.y0 && y0 <= SEEN.y1;
  const NODASH = [], DASH_UNREAD = [5, 4], DASH_OUTSIDE = [2, 3], DASH_MISSING = [4, 3];
  // the dash pattern the canvas has while items are drawn: each item starts and ends with none, so most never set one
  let nodeDash = NODASH;
  function dashTo(d) { if (d !== nodeDash) { ctx.setLineDash(d); nodeDash = d; } }
  const measureCache = new Map();     // font -> text -> width
  function measure(text, font) {
    let byText = measureCache.get(font);
    if (!byText) measureCache.set(font, byText = new Map());
    let w = byText.get(text);
    if (w === undefined) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.font = font; w = ctx.measureText(text).width; ctx.restore(); byText.set(text, w); }
    return w;
  }
  const fitCache = new Map();         // font -> text -> [room, the text shortened to fit it]
  function fitText(text, max, font) {
    text = String(text);
    let byText = fitCache.get(font);
    if (!byText) fitCache.set(font, byText = new Map());
    const hit = byText.get(text);
    if (hit && hit[0] === max) return hit[1];
    let out = text;
    if (measure(text, font) > max) {
      let lo = 0, hi = text.length;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (measure(text.slice(0, mid) + "…", font) <= max) lo = mid; else hi = mid - 1; }
      out = text.slice(0, Math.max(1, lo)) + "…";
    }
    if (byText.size > 5000) byText.clear();
    byText.set(text, [max, out]);
    return out;
  }
  const groupCount = n => String(n.members.length);
  function size(n) {
    if (n.kind === "group") { n.h = 28; n.w = clamp(measure(n.label, F.group) + measure(groupCount(n), F.group) + 52, 100, 320); }
    else if (n.kind === "schema") { n.h = 24; n.w = clamp(measure(n.label, F.small) + 40, 70, 200); }
    else if (n.kind === "table" || n.kind === "file") {
      n.h = 24; n.w = clamp(measure(n.label, F.small) + 32, 72, 230);
      n._cols = n.kind === "table" && S.colsOnMap.has(n.id) ? mapCols(n) : null;      // its columns, shown on the map
      if (n._cols) {
        const rows = Math.max(1, Math.min(n._cols.length, COLS_MAX) + (n._cols.length > COLS_MAX ? 1 : 0));
        n.h = 30 + rows * 15;
        n.w = clamp(Math.max(n.w, ...n._cols.slice(0, COLS_MAX).map(c => measure(c.name, F.small) + measure(c.type, F.tiny) + 44)), 160, 340);
      }
    }
    else if (n.kind === "item" && n.type === "Lakehouse") { n.h = 44; n.w = clamp(measure(n.label, F.lake) + 70, 150, 290); }
    else { n.h = twoLine(n) ? 40 : 34; n.w = clamp(Math.max(measure(n.label, F.item), twoLine(n) ? measure(subLine(n), F.tiny) : 0) + (n.type === "Warehouse" ? 66 : 46), 120, 280); }
  }
  const twoLine = n => !!(n.external || n.kind === "external" || n.kind === "missing");
  const subLine = n => n.external ? `in ${n.workspaceName || "another workspace"}` : n.kind === "missing" ? "not found" : "outside Fabric";
  // a rounded rectangle on the current path (the canvas's own roundRect where it has one: one call instead of ten)
  const ROUND_RECT = typeof ctx.roundRect === "function";
  function rr(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    if (ROUND_RECT && r >= 0) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.closePath();
  }
  // a card tinted with a colour: the card and the tint mixed into one colour, so it takes one fill instead of two
  const mixCache = new Map();         // colour -> tint -> the card with that tint (cleared when the theme changes)
  function mixHex(col, a) {
    let byA = mixCache.get(col);
    if (!byA) { if (mixCache.size > 256) mixCache.clear(); mixCache.set(col, byA = new Map()); }
    let out = byA.get(a);
    if (out === undefined) {
      const p = /^#([0-9a-f]{6})$/i.exec(String(C.card).trim()), q = /^#([0-9a-f]{6})$/i.exec(String(col).trim());
      if (p && q) {
        const u = parseInt(p[1], 16), v = parseInt(q[1], 16), ch = s => Math.round((u >> s & 255) * (1 - a) + (v >> s & 255) * a);
        out = "#" + ((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1);
      } else out = null;
      if (byA.size < 64) byA.set(a, out);
    }
    return out;
  }
  function fillTinted(col, a) {
    const m = mixHex(col, a);
    if (m) { ctx.fillStyle = m; ctx.fill(); return; }
    ctx.fillStyle = C.card; ctx.fill(); ctx.fillStyle = rgba(col, a); ctx.fill();
  }
  function resize() {
    const r = canvas.getBoundingClientRect();
    DPR = window.devicePixelRatio || 1; W = r.width; H = r.height;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    requestDraw();
  }
  function requestDraw() { if (!frameReq) frameReq = requestAnimationFrame(frame); }
  const reading = () => { for (const v of S.busy.values()) if (v === "reading") return true; return false; };
  function frame(t) {
    frameReq = 0;
    if (glide) stepGlide(t);
    if (S.tween) stepTween(t);
    draw(t);
    if (S.tween || glide || (BUSY_SHOWN && !REDUCED && reading())) requestDraw();
  }
  function draw(t = performance.now()) {
    const {x: ox, y: oy, k} = S.view;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = C.sheet; ctx.fillRect(0, 0, W, H);
    for (const [step, color, min] of [[24, C.grid, 10], [120, C.gridStrong, 16]]) {
      const s = step * k;
      if (s < min) continue;
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.beginPath();
      for (let x = ((ox % s) + s) % s; x < W; x += s) { const px = Math.round(x) + 0.5; ctx.moveTo(px, 0); ctx.lineTo(px, H); }
      for (let y = ((oy % s) + s) % s; y < H; y += s) { const py = Math.round(y) + 0.5; ctx.moveTo(0, py); ctx.lineTo(W, py); }
      ctx.stroke();
    }
    if (!S.ws) return;
    const m = 40 + 8 / k;                                    // room for halos, pins and badges around an item
    SEEN.x0 = -ox / k - m; SEEN.y0 = -oy / k - m; SEEN.x1 = (W - ox) / k + m; SEEN.y1 = (H - oy) / k + m;
    FRAME++; DRAWING = true; BUSY_SHOWN = false;
    try { drawMap(t, k, ox, oy); } finally { DRAWING = false; }
  }
  function drawMap(t, k, ox, oy) {
    ctx.setTransform(DPR * k, 0, 0, DPR * k, DPR * ox, DPR * oy);
    const act = S.active;
    drawLanes(act);
    edgeDash = null;
    for (const e of V.edges) drawEdge(e, act, k);
    ctx.setLineDash(NODASH); nodeDash = NODASH;
    for (const n of V.nodes) if (inSeen(n.x - n.w / 2, n.y - n.h / 2, n.x + n.w / 2, n.y + n.h / 2)) drawNode(n, act, k, t);
    if (k < 0.5) farLabels(act, k);
    drawBadge(k);
    const pr = S.press;
    if (pr && pr.type === "node" && pr.moved && pr.slot) {                         // the dragged dataset on top, and where it will go
      ctx.setTransform(DPR * k, 0, 0, DPR * k, DPR * ox, DPR * oy);
      for (const g of [...pr.followers, ...pr.movers]) drawNode(g.m, act, k, t);
      if (pr.insert) {
        const g = pr.insert;
        ctx.save(); ctx.setLineDash([]); ctx.strokeStyle = C.read; ctx.fillStyle = C.read; ctx.lineWidth = 2.5 / k;
        ctx.beginPath(); ctx.moveTo(g.x0, g.y); ctx.lineTo(g.x1, g.y); ctx.stroke();
        for (const x of [g.x0, g.x1]) { ctx.beginPath(); ctx.arc(x, g.y, 3.5 / k, 0, 7); ctx.fill(); }
        ctx.restore();
      }
    }
    if (pr && pr.type === "node" && pr.moved && pr.guides && pr.guides.length) {     // snap guides
      ctx.setTransform(DPR * k, 0, 0, DPR * k, DPR * ox, DPR * oy);
      ctx.save(); ctx.setLineDash([4 / k, 3 / k]); ctx.lineWidth = 1.2 / k; ctx.strokeStyle = C.run;
      for (const g of pr.guides) { ctx.beginPath(); if (g.x !== undefined) { ctx.moveTo(g.x, g.y0); ctx.lineTo(g.x, g.y1); } else { ctx.moveTo(g.x0, g.y); ctx.lineTo(g.x1, g.y); } ctx.stroke(); }
      ctx.restore();
    }
    if (S.flash) { if (performance.now() - S.flash.t0 < 1400) requestDraw(); else S.flash = null; }
    if (pr && pr.type === "box" && pr.moved) {
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      const bx = Math.min(pr.x0, pr.x1), by = Math.min(pr.y0, pr.y1), bw = Math.abs(pr.x1 - pr.x0), bh = Math.abs(pr.y1 - pr.y0);
      ctx.fillStyle = rgba(C.read, 0.08); ctx.fillRect(bx, by, bw, bh);
      ctx.setLineDash([5, 4]); ctx.lineWidth = 1.2; ctx.strokeStyle = C.read; ctx.strokeRect(bx + 0.5, by + 0.5, bw, bh); ctx.setLineDash([]);
    }
  }
  // Zoomed out, the names inside the boxes are too small to read: write the ones that matter
  // (the highlighted chain, lakehouses, groups, the hovered item) above their boxes at a readable size.
  // A name that would overlap one already written is left out; a grid of written names finds those quickly.
  function farLabels(act, k) {
    const size = 11.5 / k, cell = 128 / k, grid = new Map();
    ctx.font = `600 ${size}px ${FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
    ctx.lineJoin = "round"; ctx.lineWidth = 4 / k; ctx.strokeStyle = C.sheet;
    const want = n => n.id === S.hover || n.id === S.sel || (act ? act.has(n.id) && n.kind !== "group" :
      n.kind === "group" || n.kind === "schema" || (n.kind === "item" && holdsData(n.type)) || n.kind === "missing");
    const list = [];
    const add = n => {
      const text = n.kind === "group" ? `${n.label} ${n.members.length}` : n.label;
      const w = measure(text, F.far) / k, y = n.y - n.h / 2 - 3 / k, box = [n.x - w / 2, y - size, n.x + w / 2, y];
      if (inSeen(box[0], box[1], box[2], box[3])) list.push({n, text, y, box});
    };
    for (const n of V.nodes) if (want(n)) add(n);
    list.sort((a, b) => (b.n.id === S.sel) - (a.n.id === S.sel) || (a.n.kind === "table") - (b.n.kind === "table"));
    for (const lane of LANES) {                   // a lakehouse's later columns carry its name too
      const box = lane.ghost && laneBox(lane), p = box && box.pill;
      if (p && (act ? lane.lit && act.has(box.head.id) : true))
        add({id: lane.key, kind: "item", type: box.head.type, label: box.head.label, x: (p.x0 + p.x1) / 2, y: p.y0 + 12, w: p.x1 - p.x0, h: 24});
    }
    const cells = (b, f) => {
      const cx1 = Math.floor(b[2] / cell), cy1 = Math.floor(b[3] / cell);
      for (let cx = Math.floor(b[0] / cell); cx <= cx1; cx++) for (let cy = Math.floor(b[1] / cell); cy <= cy1; cy++) if (f(cx * 65536 + cy)) return true;
      return false;
    };
    const taken = box => cells(box, key => { const l = grid.get(key); return !!l && l.some(b => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3]); });
    for (const {n, text, y, box} of list) {
      if (n.id !== S.sel && taken(box)) continue;
      cells(box, key => { let l = grid.get(key); if (!l) grid.set(key, l = []); l.push(box); return false; });
      ctx.strokeText(text, n.x, y); ctx.fillStyle = n.kind === "missing" ? C.error : C.ink; ctx.fillText(text, n.x, y);
    }
  }
  // a link's path: the start, then curves [c1x, c1y, c2x, c2y, x, y] and straight runs [x, y];
  // how near a point comes to it, measured at `per` points along each part
  function nearness(g, per, x, y) {
    let best = Infinity, px = g.sx, py = g.sy;
    for (const sg of g.segs) {
      const line = sg.length === 2;
      for (let i = 1; i <= per; i++) {
        const u = i / per, v = 1 - u;
        const qx = line ? px + (sg[0] - px) * u : v * v * v * px + 3 * v * v * u * sg[0] + 3 * v * u * u * sg[2] + u * u * u * sg[4];
        const qy = line ? py + (sg[1] - py) * u : v * v * v * py + 3 * v * v * u * sg[1] + 3 * v * u * u * sg[3] + u * u * u * sg[5];
        const d = Math.hypot(qx - x, qy - y);
        if (d < best) best = d;
      }
      px = sg[sg.length - 2]; py = sg[sg.length - 1];
    }
    return best;
  }
  // the middle of a link, for its count: halfway along a direct one, on the middle straight run of a long one
  function midOf(g) {
    const runs = [];
    let px = g.sx, py = g.sy;
    for (const sg of g.segs) { if (sg.length === 2) runs.push([(px + sg[0]) / 2, (py + sg[1]) / 2]); px = sg[sg.length - 2]; py = sg[sg.length - 1]; }
    if (runs.length) return runs[(runs.length - 1) >> 1];
    const sg = g.segs[0];
    return [(g.sx + 3 * sg[0] + 3 * sg[2] + sg[4]) / 8, (g.sy + 3 * sg[1] + 3 * sg[3] + sg[5]) / 8];
  }
  const anchorY = n => n._cols ? n.y - n.h / 2 + 12 : n.y;
  // links run from side to side: across the gap between two columns (one passing columns runs
  // through the slot left for it in each), or looping out right within one
  function geom(e, s, t) {
    const gap = Math.abs(t.x - s.x) - (s.w + t.w) / 2, sy = anchorY(s), ty = anchorY(t);
    if (gap > 8) {
      const dir = t.x > s.x ? 1 : -1, sx = s.x + dir * s.w / 2, tx = t.x - dir * t.w / 2, segs = [];
      let r = ROUTES.get(e.id), px = sx, py = sy;
      if (r && !((r[0] - sx) * dir > 0 && (tx - r[r.length - 2]) * dir > 0)) r = null;      // its ends were moved past it
      const curve = (x, y) => { const d = Math.max(30, Math.abs(x - px) * 0.45) * dir; segs.push([px + d, py, x - d, y, x, y]); px = x; py = y; };
      if (r) for (let i = 0; i + 3 < r.length; i += 4) { curve(r[i], r[i + 1]); segs.push([r[i + 2], r[i + 3]]); px = r[i + 2]; py = r[i + 3]; }
      curve(tx, ty);
      return {sx, sy, segs, tx, ty};
    }
    const sx = s.x + s.w / 2, tx = t.x + t.w / 2, d = 46 + Math.abs(ty - sy) * 0.12;
    return {sx, sy, segs: [[sx + d, sy, tx + d, ty, tx, ty]], tx, ty};
  }
  // A link's shape is kept until one of its ends moves or changes size, or the routes change (ROUTE_GEN).
  // Its box (x0..x1, y0..y1) holds all of it: a curve stays inside its control points.
  function shapeOf(e, s, t) {
    let c = e._shape;
    const sc = !!s._cols, tc = !!t._cols;
    if (c && c.gen === ROUTE_GEN && c.sx === s.x && c.sy === s.y && c.sw === s.w && c.sh === s.h && c.sc === sc &&
        c.tx === t.x && c.ty === t.y && c.tw === t.w && c.th === t.h && c.tc === tc) return c.g;
    const g = geom(e, s, t);
    let x0 = Math.min(g.sx, g.tx), x1 = Math.max(g.sx, g.tx), y0 = Math.min(g.sy, g.ty), y1 = Math.max(g.sy, g.ty);
    for (const sg of g.segs) for (let i = 0; i < sg.length; i += 2) {
      const x = sg[i], y = sg[i + 1];
      if (x < x0) x0 = x; else if (x > x1) x1 = x;
      if (y < y0) y0 = y; else if (y > y1) y1 = y;
    }
    Object.assign(g, {x0, y0, x1, y1, mid: null, path: null, drawn: false, tip: null, tipSz: 0, tipLast: 0});
    if (!c) c = e._shape = {};
    Object.assign(c, {gen: ROUTE_GEN, sx: s.x, sy: s.y, sw: s.w, sh: s.h, sc, tx: t.x, ty: t.y, tw: t.w, th: t.h, tc, g});
    return g;
  }
  let edgeDash = null;                // the dash pattern the canvas has while the links are drawn
  // a link's line and its arrowhead, onto the canvas's path or a Path2D kept for the next frames
  function traceLink(q, g) {
    q.moveTo(g.sx, g.sy);
    for (const sg of g.segs) if (sg.length === 2) q.lineTo(sg[0], sg[1]); else q.bezierCurveTo(sg[0], sg[1], sg[2], sg[3], sg[4], sg[5]);
  }
  function traceTip(q, g, sz) {
    const last = g.segs[g.segs.length - 1], ang = Math.atan2(g.ty - last[3], g.tx - last[2]);
    q.moveTo(g.tx, g.ty);
    q.lineTo(g.tx - sz * Math.cos(ang - 0.42), g.ty - sz * Math.sin(ang - 0.42));
    q.lineTo(g.tx - sz * Math.cos(ang + 0.42), g.ty - sz * Math.sin(ang + 0.42));
    q.closePath();
  }
  function drawEdge(e, act, k) {
    const s = S.nodes.get(e.source), t = S.nodes.get(e.target);
    if (!s || !t || e.kind === "structure") return;      // a lakehouse's folders and tables sit in its column
    const g = shapeOf(e, s, t);
    if (!inSeen(g.x0, g.y0, g.x1, g.y1)) return;
    const st = EDGE[e.kind] || EDGE.references, dash = st.dash.length ? st.dash : NODASH;
    const on = !act || (act.has(s.id) && act.has(t.id));
    const sel = S.selEdge === e.id, hov = S.hoverEdge === e.id;
    ctx.globalAlpha = on ? (st.settings && !sel && !hov ? (act ? 0.75 : 0.45) : 1) : 0.07;
    const color = C[st.color] || C.muted;
    // the path is kept (Path2D) once the link is drawn the same way twice; while it moves it is drawn directly
    if (!g.path && g.drawn) traceLink(g.path = new Path2D(), g);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(st.w * (sel || hov ? 2.1 : act && on ? 1.35 : 1), 0.9 / k);
    if (edgeDash !== dash) { ctx.setLineDash(dash); edgeDash = dash; }
    if (g.path) ctx.stroke(g.path); else { ctx.beginPath(); traceLink(ctx, g); ctx.stroke(); g.drawn = true; }
    if (st.arrow) {
      const sz = Math.max(8, 6 / k);
      ctx.fillStyle = color;
      if (g.tip && g.tipSz === sz) ctx.fill(g.tip);
      else if (g.tipLast === sz) { traceTip(g.tip = new Path2D(), g, sz); g.tipSz = sz; ctx.fill(g.tip); }
      else { ctx.beginPath(); traceTip(ctx, g, sz); ctx.fill(); g.tipLast = sz; }      // zooming: its size changes every frame
    }
    if (e.members.length > 1 && k > 0.45 && on) {
      const [mx, my] = g.mid || (g.mid = midOf(g));
      const label = String(e.members.length);
      if (edgeDash !== NODASH) { ctx.setLineDash(NODASH); edgeDash = NODASH; }
      ctx.font = F.tiny; const w = measure(label, F.tiny) + 8;
      ctx.beginPath(); rr(mx - w / 2, my - 7, w, 14, 7); ctx.fillStyle = C.card; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = color; ctx.stroke();
      ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(label, mx, my + 0.5);
    }
    ctx.globalAlpha = 1;
  }
  function state(n) {
    if (n.kind !== "item") return n.kind;
    if (n.external) return "ext";
    const b = S.busy.get(n.itemId);
    if (b) return "busy";
    const sc = S.scans.get(n.itemId);
    if (!sc) return n.scannable ? "none" : "na";
    return sc.status === "ok" ? "ok" : sc.status === "unsupported" ? "na" : "err";
  }
  function glyph(type, x, y, color) {
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.3; ctx.beginPath();     // what it sets is set again before use
    switch (type) {
      case "Notebook": rr(x - 5, y - 6.5, 10, 13, 1.5); ctx.moveTo(x - 2.5, y - 2.5); ctx.lineTo(x + 2.5, y - 2.5); ctx.moveTo(x - 2.5, y + 0.5); ctx.lineTo(x + 2.5, y + 0.5); ctx.moveTo(x - 2.5, y + 3.5); ctx.lineTo(x + 1, y + 3.5); ctx.stroke(); break;
      case "DataPipeline": ctx.arc(x - 5, y, 2.3, 0, 7); ctx.moveTo(x + 7.3, y); ctx.arc(x + 5, y, 2.3, 0, 7); ctx.moveTo(x - 2.5, y); ctx.lineTo(x + 2.7, y); ctx.stroke(); break;
      case "SemanticModel": for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i + Math.PI / 6; i ? ctx.lineTo(x + Math.cos(a) * 6.5, y + Math.sin(a) * 6.5) : ctx.moveTo(x + Math.cos(a) * 6.5, y + Math.sin(a) * 6.5); } ctx.closePath(); ctx.stroke(); ctx.beginPath(); ctx.arc(x, y, 1.8, 0, 7); ctx.fill(); break;
      case "Report": ctx.rect(x - 5.5, y + 1, 3, 5); ctx.rect(x - 1.5, y - 3, 3, 9); ctx.rect(x + 2.5, y - 6, 3, 12); ctx.fill(); break;
      case "Environment": ctx.arc(x, y, 4, 0, 7); for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i; ctx.moveTo(x + Math.cos(a) * 4.5, y + Math.sin(a) * 4.5); ctx.lineTo(x + Math.cos(a) * 7, y + Math.sin(a) * 7); } ctx.stroke(); break;
      case "Warehouse": case "SQLEndpoint": ctx.rect(x - 6, y - 6, 12, 4); ctx.rect(x - 6, y - 1, 12, 4); ctx.rect(x - 6, y + 4, 12, 3); ctx.stroke(); break;
      case "SparkJobDefinition": ctx.moveTo(x + 1.5, y - 7); ctx.lineTo(x - 4, y + 1); ctx.lineTo(x, y + 1); ctx.lineTo(x - 1.5, y + 7); ctx.lineTo(x + 4.5, y - 1.5); ctx.lineTo(x + 0.5, y - 1.5); ctx.closePath(); ctx.fill(); break;
      case "Dataflow": ctx.moveTo(x - 7, y - 2); ctx.bezierCurveTo(x - 3, y - 7, x + 1, y + 3, x + 7, y - 2); ctx.moveTo(x - 7, y + 3); ctx.bezierCurveTo(x - 3, y - 2, x + 1, y + 8, x + 7, y + 3); ctx.stroke(); break;
      case "Lakehouse": rr(x - 7, y - 4.5, 14, 9, 4.5); ctx.stroke(); break;
      case "External": ctx.arc(x, y, 6, 0, 7); ctx.moveTo(x - 6, y); ctx.lineTo(x + 6, y); ctx.moveTo(x, y - 6); ctx.bezierCurveTo(x + 4, y - 3, x + 4, y + 3, x, y + 6); ctx.bezierCurveTo(x - 4, y + 3, x - 4, y - 3, x, y - 6); ctx.stroke(); break;
      default: ctx.arc(x, y, 4.5, 0, 7); ctx.stroke();
    }
  }
  function drawNode(n, act, k, t) {
    const dim = act && !act.has(n.id);
    ctx.globalAlpha = dim ? 0.2 : 1;
    const x = n.x - n.w / 2, y = n.y - n.h / 2, st = state(n);
    const selected = isSel(n.id), hovered = S.hover === n.id || (BOXSET !== null && BOXSET.has(n.id));
    const pinned = S.pinned === n.id;
    if (S.flash && S.flash.id === n.id) {                     // just found: an expanding ring
      const p = Math.min(1, (performance.now() - S.flash.t0) / 1400), g = 6 + 22 * p;
      ctx.save(); ctx.globalAlpha = 1 - p; ctx.setLineDash(NODASH); ctx.lineWidth = 3; ctx.strokeStyle = C.read;
      ctx.beginPath(); rr(x - g, y - g, n.w + 2 * g, n.h + 2 * g, 8 + g); ctx.stroke(); ctx.restore();
    }
    if (pinned) {
      ctx.beginPath(); rr(x - 9, y - 9, n.w + 18, n.h + 18, n.kind === "group" || (n.type === "Lakehouse" && n.kind === "item") ? (n.h + 18) / 2 : 10);
      ctx.lineWidth = 2.5; ctx.strokeStyle = C.ink; ctx.stroke();
    }
    if (selected || hovered) {
      ctx.beginPath(); rr(x - 5, y - 5, n.w + 10, n.h + 10, n.kind === "group" || (n.type === "Lakehouse" && n.kind === "item") ? (n.h + 10) / 2 : 7);
      ctx.fillStyle = C.halo; ctx.fill();
      if (selected) { ctx.lineWidth = 2; ctx.strokeStyle = C.read; ctx.stroke(); }
    }
    const dashed = st === "none" || st === "busy";
    dashTo(dashed ? DASH_UNREAD : st === "ext" || n.kind === "external" ? DASH_OUTSIDE : n.kind === "missing" ? DASH_MISSING : NODASH);
    ctx.lineDashOffset = st === "busy" && !REDUCED ? -((t / 45) % 9) : 0;
    if (st === "busy") BUSY_SHOWN = true;
    if (n.kind === "group") {
      ctx.beginPath(); rr(x, y, n.w, n.h, n.h / 2);
      ctx.fillStyle = C.sheet; ctx.fill(); dashTo(NODASH); ctx.lineWidth = 1.2; ctx.strokeStyle = C.ink2; ctx.stroke();
      const open = groupAllOn(n);
      ctx.font = F.group; ctx.fillStyle = C.ink; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      const label = fitText(n.label, n.w - 46 - measure(groupCount(n), F.group), F.group);
      if (k >= 0.5) {
        ctx.fillText(label, x + 13, n.y + 0.5);
        ctx.fillStyle = C.muted; ctx.fillText(groupCount(n), x + 19 + measure(label, F.group), n.y + 0.5);
      }
      ctx.strokeStyle = C.ink2; ctx.lineWidth = 1.4; ctx.beginPath();
      ctx.moveTo(x + n.w - 18, n.y); ctx.lineTo(x + n.w - 10, n.y);
      if (!open) { ctx.moveTo(x + n.w - 14, n.y - 4); ctx.lineTo(x + n.w - 14, n.y + 4); }
      ctx.stroke();
    } else if (n.kind === "item" && n.type === "Lakehouse") {
      const col = lakeColor(n), r = n.h / 2;
      ctx.beginPath(); rr(x, y, n.w, n.h, r);
      fillTinted(col, 0.24);
      ctx.lineWidth = 1.5; ctx.strokeStyle = st === "err" ? C.error : C.ink; ctx.stroke(); dashTo(NODASH);
      ctx.beginPath(); ctx.moveTo(x + r * 0.85, y + 3); ctx.lineTo(x + r * 0.85, y + n.h - 3);
      ctx.moveTo(x + n.w - r * 0.85, y + 3); ctx.lineTo(x + n.w - r * 0.85, y + n.h - 3);
      ctx.moveTo(x - 7, n.y); ctx.lineTo(x, n.y); ctx.moveTo(x + n.w, n.y); ctx.lineTo(x + n.w + 7, n.y);
      ctx.strokeStyle = rgba(C.ink, 0.5); ctx.lineWidth = 1; ctx.stroke();
      ctx.font = F.lake; ctx.fillStyle = C.ink; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      if (k >= 0.5) ctx.fillText(fitText(n.label, n.w - r * 2 - 8, F.lake), n.x, n.y + 0.5);
      drawToggle(n);
    } else if (n.kind === "schema") {
      const col = lakeColor(S.nodes.get(n.parent));
      ctx.beginPath(); rr(x, y, n.w, n.h, 4);
      fillTinted(col, 0.22);
      dashTo(NODASH); ctx.lineWidth = 1.2; ctx.strokeStyle = col; ctx.stroke();
      ctx.font = F.mark; ctx.fillStyle = col; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      if (n.sec === "files" || n.sec === "t:Tables") {
        ctx.beginPath(); ctx.moveTo(x + 7, y + 7); ctx.lineTo(x + 11, y + 7); ctx.lineTo(x + 12.5, y + 8.5); ctx.lineTo(x + 19, y + 8.5);
        ctx.lineTo(x + 19, y + 17); ctx.lineTo(x + 7, y + 17); ctx.closePath(); ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.stroke();
      } else ctx.fillText("{ }", x + 7, n.y + 0.5);
      if (k >= 0.42) { ctx.font = F.small; ctx.fillStyle = C.ink; ctx.fillText(fitText(n.label, n.w - 48, F.small), x + 27, n.y + 0.5); }
      drawToggle(n);
    } else if (n.kind === "table" || n.kind === "file") {
      const col = colorOf(n);
      const parentRead = S.scans.has((S.nodes.get(n.parent) || {}).itemId || "");
      ctx.beginPath(); rr(x, y, n.w, n.h, 3);
      fillTinted(col, n.kind === "file" ? 0.07 : 0.13);
      dashTo(n.kind === "table" && parentRead && !n.listed ? DASH_MISSING : NODASH);
      ctx.lineWidth = 1.1; ctx.strokeStyle = col; ctx.stroke(); dashTo(NODASH);
      strokeRowIcon(n, x, y);
      if (k >= 0.42) {
        ctx.font = F.small; ctx.fillStyle = C.ink; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        const shown = n.kind === "file" ? n.label.replace(/^Files\//, "") : n.kind === "table" && n.schema ? n.table : n.label;   // under its folder heading
        ctx.fillText(fitText(shown, n.w - 30, F.small), x + 23, (n._cols ? y + 12 : n.y) + 0.5);
        if (n._cols) drawCols(n, x, y, col);
      }
    } else {
      ctx.beginPath(); rr(x, y, n.w, n.h, 4);
      ctx.fillStyle = C.card; ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = st === "err" || n.kind === "missing" ? C.error : st === "na" ? C.muted : C.ink;
      ctx.stroke(); dashTo(NODASH);
      const gtype = n.kind === "external" ? "External" : n.type;
      glyph(gtype, x + 15, n.y, n.kind === "missing" ? C.error : colorOf(n));
      ctx.font = F.item; ctx.fillStyle = st === "na" ? C.ink2 : C.ink; ctx.textAlign = "left"; ctx.textBaseline = "middle";
      const room = n.type === "Warehouse" ? 58 : 38;             // a warehouse keeps room for its + / −
      if (k < 0.42) { /* the far label carries the name */ } else if (twoLine(n)) {
        ctx.fillText(fitText(n.label, n.w - room, F.item), x + 28, n.y - 6);
        ctx.font = F.tiny; ctx.fillStyle = n.kind === "missing" ? C.error : C.muted;
        ctx.fillText(fitText(subLine(n), n.w - room, F.tiny), x + 28, n.y + 8);
      } else ctx.fillText(fitText(n.label, n.w - room, F.item), x + 28, n.y + 0.5);
      if (n.kind === "item" && n.type === "Warehouse") drawToggle(n);
      if (st === "err") {
        ctx.beginPath(); ctx.arc(x + n.w - 2, y + 2, 7, 0, 7); ctx.fillStyle = C.error; ctx.fill();
        ctx.fillStyle = C.card; ctx.font = F.badge; ctx.textAlign = "center"; ctx.fillText("!", x + n.w - 2, y + 2.5);
      }
    }
    if (pinned) drawPin(x - 7, y - 7);
    dashTo(NODASH); ctx.lineDashOffset = 0; ctx.globalAlpha = 1;
  }
  // the table or folder sign at the left of a dataset; kept (Path2D) once the dataset is drawn twice in the same place
  function traceRowIcon(q, kind, x, y) {
    if (kind === "table") { q.rect(x + 7, y + 7, 10, 10); q.moveTo(x + 7, y + 10.5); q.lineTo(x + 17, y + 10.5); q.moveTo(x + 7, y + 14); q.lineTo(x + 17, y + 14); q.moveTo(x + 11, y + 10.5); q.lineTo(x + 11, y + 17); }
    else { q.moveTo(x + 7, y + 8); q.lineTo(x + 11, y + 8); q.lineTo(x + 12.5, y + 9.5); q.lineTo(x + 18, y + 9.5); q.lineTo(x + 18, y + 17); q.lineTo(x + 7, y + 17); q.closePath(); }
  }
  function strokeRowIcon(n, x, y) {
    let c = n._icon;
    if (c && c.x === x && c.y === y && c.kind === n.kind) {
      if (!c.path) traceRowIcon(c.path = new Path2D(), n.kind, x, y);
      ctx.stroke(c.path); return;
    }
    if (!c) c = n._icon = {};
    c.x = x; c.y = y; c.kind = n.kind; c.path = null;
    ctx.beginPath(); traceRowIcon(ctx, n.kind, x, y); ctx.stroke();
  }
  function badgeNode() {
    const id = S.hover || S.sel, n = id && S.nodes.get(id);
    return n && n.url && V.vis.has(n.id) && n.kind !== "group" ? n : null;
  }
  function badgeRect(n, k) { const s = 20 / k; return {x: n.x + n.w / 2 - s * 0.45, y: n.y - n.h / 2 - s * 0.6, s}; }
  function drawBadge(k) {
    const n = badgeNode();
    if (!n) return;
    const b = badgeRect(n, k), p = b.s / 20;
    ctx.beginPath(); rr(b.x, b.y, b.s, b.s, 4 * p); ctx.fillStyle = C.ink; ctx.fill();
    ctx.strokeStyle = C.card; ctx.lineWidth = 1.5 * p; ctx.beginPath();
    ctx.moveTo(b.x + 11 * p, b.y + 5 * p); ctx.lineTo(b.x + 15 * p, b.y + 5 * p); ctx.lineTo(b.x + 15 * p, b.y + 9 * p);
    ctx.moveTo(b.x + 15 * p, b.y + 5 * p); ctx.lineTo(b.x + 9 * p, b.y + 11 * p);
    ctx.moveTo(b.x + 13 * p, b.y + 11.5 * p); ctx.lineTo(b.x + 13 * p, b.y + 15 * p); ctx.lineTo(b.x + 5 * p, b.y + 15 * p); ctx.lineTo(b.x + 5 * p, b.y + 7 * p); ctx.lineTo(b.x + 8.5 * p, b.y + 7 * p);
    ctx.stroke();
  }

  // ============================================================ view control
  // whether any of the map shows in the window (a view saved in a bigger window may show none)
  const anyOnScreen = () => V.nodes.some(n => { const x = n.x * S.view.k + S.view.x, y = n.y * S.view.k + S.view.y; return x > 0 && x < W && y > 0 && y < H; });
  // Fit everything, or a set of nodes. A set too wide to read when fitted (a long lineage) is shown
  // at a readable zoom, centred on the selected item, so the rest of the chain can be followed by panning.
  function fit(animate = true, ids = null) {
    const list = ids ? V.nodes.filter(n => ids.has(n.id)) : V.nodes;
    if (!list.length || !W) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of list) { x0 = Math.min(x0, n.x - n.w / 2); x1 = Math.max(x1, n.x + n.w / 2); y0 = Math.min(y0, n.y - n.h / 2); y1 = Math.max(y1, n.y + n.h / 2); }
    const k = clamp(Math.min((W - 80) / (x1 - x0 + 1), (H - 150) / (y1 - y0 + 1)), 0.15, 1.3);
    const sel = ids && S.sel && S.nodes.get(S.sel);
    if (ids && k < 0.6 && sel && Number.isFinite(sel.x)) {
      goTo({k: 0.6, x: W / 2 - sel.x * 0.6, y: (H - 40) / 2 - (y0 + y1) / 2 * 0.6}, animate);
      return;
    }
    goTo({k, x: W / 2 - (x0 + x1) / 2 * k, y: (H - 40) / 2 - (y0 + y1) / 2 * k}, animate);
  }
  // The view gliding to a new place (fit, centring on an item). It is stepped by the frame loop, so the map
  // is drawn once a frame while it also rearranges; moving the map yourself stops it.
  let glide = null;
  function goTo(target, animate = true) {
    if (!animate || REDUCED) { glide = null; S.view = target; requestDraw(); return; }
    glide = {from: {...S.view}, to: target, t0: performance.now(), dur: 280};
    requestDraw();
  }
  function stepGlide(now) {
    const {from, to, t0, dur} = glide, p = Math.min(1, Math.max(0, (now - t0) / dur)), e = 1 - Math.pow(1 - p, 3);
    S.view = {x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, k: from.k + (to.k - from.k) * e};
    if (p >= 1) glide = null;
  }
  function centerOn(n) {
    if (!n || !Number.isFinite(n.x)) return;
    const k = Math.max(S.view.k, 0.75);
    goTo({k, x: W / 2 - n.x * k, y: H / 2 - n.y * k});
  }
  function reveal(id) {
    const n = S.nodes.get(id);
    if (!n) { toast("That item isn't in this workspace."); return; }
    S.hidden.delete(id);
    if (n.kind === "table" || n.kind === "file") { S.shown.add(id); if (n.parent) { S.shown.add(n.parent); S.hidden.delete(n.parent); } if (!S.opts.tables) setOpt("tables", true); }
    else if (n.kind === "group") { S.expanded.add(id); }
    else if (AWAY.has(id)) showWithLakes(id);           // off the map with its folders: back with its datasets
    else S.shown.add(id);
    rebuildView();
    select(id);
    // once the map has finished rearranging, centre on it and make it pulse
    setTimeout(() => { const m = S.nodes.get(id); if (m && V.vis.has(id)) { centerOn(m); S.flash = {id, t0: performance.now()}; requestDraw(); } }, 520);
  }

  // ============================================================ selection and lineage
  function select(id, scan = true) {
    S.sel = id; S.selEdge = null; S.multi = new Set(id ? [id] : []);
    computeActive();
    const n = id && S.nodes.get(id);
    if (n && n.kind === "table") S.colTarget = id;
    if (scan && n && n.kind === "item" && !n.external && n.scannable && !S.scans.has(n.itemId) && !S.busy.has(n.itemId)) enqueue(n.itemId);
    renderDetails(); renderTree(); renderColumns(); requestDraw(); refocus();
  }
  function selectEdge(e) { S.selEdge = e.id; S.sel = null; S.multi = new Set(); computeActive(); renderDetails(); renderTree(); requestDraw(); refocus(); }
  // When the highlighted chain changes, line it up (it stays lined up after the
  // selection is cleared, until something else is highlighted or Re-layout tidies up)
  function refocus() {
    if (!S.active || S.active.size < 2) return;
    if (S.focusIds && S.focusIds.size === S.active.size && [...S.active].every(id => S.focusIds.has(id))) return;   // the same chain
    S.focusIds = new Set(S.active);
    layoutStructured(true, S.sel && S.active.has(S.sel) ? S.sel : null);
  }
  function selectMany(ids, add = false) {
    const set = add ? new Set(S.multi) : new Set();
    for (const id of ids) set.add(id);
    if (set.size <= 1) { select(set.size ? [...set][0] : null, false); return; }
    S.multi = set; S.sel = null; S.selEdge = null;
    computeActive(); renderDetails(); renderTree(); requestDraw(); refocus();
  }
  function toggleInSelection(id) {
    const set = new Set(S.multi);
    if (set.has(id)) set.delete(id); else set.add(id);
    selectMany([...set]);
  }
  function clearSelection() { S.sel = null; S.selEdge = null; S.multi = new Set(); computeActive(); renderDetails(); renderTree(); requestDraw(); }
  const isSel = id => S.sel === id || S.multi.has(id);
  function computeActive() {
    if (S.pinned) {                                           // a pinned highlight stays, whatever is selected
      if (!S.nodes.has(S.pinned)) S.pinned = null;
      else { S.active = activeFor(S.nodes.get(S.pinned)); return; }
    }
    if (S.hl === "none") { S.active = null; return; }        // Selected only: nothing else lights up or dims
    if (S.selEdge) { const e = V.edges.find(x => x.id === S.selEdge); S.active = e ? new Set([e.source, e.target]) : null; return; }
    if (S.multi.size > 1) {                                  // several selected: what they share, upstream and downstream
      const start = [];
      for (const id of S.multi) {
        if (!V.vis.has(id)) continue;
        start.push(id);
        const n = S.nodes.get(id);
        if (n && ((n.kind === "item" && holdsData(n.type)) || n.kind === "missing" || n.kind === "external" || n.external))
          for (const m of V.nodes) if (m.parent === id) start.push(m.id);
      }
      S.active = start.length ? lineage(start, S.hl !== "direct") : null;
      return;
    }
    S.active = activeFor(S.sel && S.nodes.get(S.sel));
  }
  // what one node lights up: a dataset its thread (in the chosen direction), anything else its lineage
  function activeFor(n) {
    if (!n || !V.vis.has(n.id)) return null;
    if (isTable(n)) {
      const a = thread(n.id, S.threadDir, S.hl !== "direct");
      return a.size <= 2 ? null : a;                         // only itself (and its lakehouse): nothing to light up
    }
    let start = [n.id];
    if (n.kind === "group") start = [n.id, ...n.members.filter(m => V.vis.has(m))];
    else if (n.kind === "schema") start = [n.id, ...V.nodes.filter(m => m.schemaNode === n.id).map(m => m.id)];
    else if ((n.kind === "item" && holdsData(n.type)) || n.kind === "missing" || n.kind === "external" || n.external)
      start = [n.id, ...V.nodes.filter(m => m.parent === n.id).map(m => m.id)];
    const a = lineage(start, S.hl !== "direct");
    return a.size <= start.length && n.kind !== "group" ? null : a;   // nothing linked yet: don't dim the map
  }
  // Pin: keep this node's lineage highlighted while other items are clicked and selected
  function pinHighlight(id) {
    if (!S.nodes.has(id)) return;
    ensureHighlight();
    S.pinned = id;
    select(id, false);
    renderTitle();
  }
  function unpinHighlight() {
    if (!S.pinned) return;
    S.pinned = null;
    computeActive(); renderDetails(); renderTree(); renderTitle(); requestDraw(); refocus();
  }
  // The thread of a dataset. Inputs: the items that write it, everything those read and write, then
  // upstream from what they read. Outputs: the items that read it, everything those read and write,
  // then downstream from what they write. Both: the two together. Only the items right next to the
  // dataset get their full context; further along only the chosen direction is followed.
  function thread(id, dir, full, G = V) {
    const set = new Set([id]);
    const ins = x => (G.inn.get(x) || []).filter(e => LINEAGE.has(e.kind)).map(e => e.source);
    const outs = x => (G.out.get(x) || []).filter(e => LINEAGE.has(e.kind)).map(e => e.target);
    const walk = (start, next) => {
      const seen = new Set(start), stack = [...start];
      while (stack.length) for (const y of next(stack.pop())) if (!seen.has(y)) { seen.add(y); set.add(y); stack.push(y); }
    };
    const side = (near, onward, next) => {
      for (const p of near) {
        set.add(p);
        if (!full) continue;
        for (const x of ins(p)) set.add(x);
        for (const x of outs(p)) set.add(x);
      }
      if (full) walk(near.flatMap(onward), next);
    };
    if (dir !== "out") side(ins(id), ins, ins);       // where it comes from, and on upstream
    if (dir !== "in") side(outs(id), outs, outs);     // where it goes, and on downstream
    return finishActive(set, [id], G);
  }
  // what is lit with the lineage: direct settings links of the start, lakehouses and folders of lit tables
  function finishActive(set, start, G = V) {
    for (const id of start) for (const e of G.adj.get(id) || []) if (!LINEAGE.has(e.kind) && e.kind !== "structure") set.add(e.source === id ? e.target : e.source);
    for (const id of [...set]) {
      const m = S.nodes.get(id);
      if (m && m.parent && (G !== V || V.vis.has(m.parent))) set.add(m.parent);
      if (m && m.schemaNode && V.vis.has(m.schemaNode)) set.add(m.schemaNode);
    }
    return set;
  }
  function setThreadDir(dir) {
    S.threadDir = dir; store.set("threadDir", dir);
    const n = S.sel && S.nodes.get(S.sel);
    if (n && isTable(n) && !S.focusMode) { revealLineage(n.id); return; }
    if (S.focusMode) refreshFocus();
    computeActive(); renderDetails(); renderTree(); requestDraw(); refocus();
  }
  function lineage(start, full, G = V) {
    const set = new Set(start);
    for (const dir of ["down", "up"]) {
      const seen = new Set(start), stack = [...start];
      while (stack.length) {
        const id = stack.pop();
        for (const e of (dir === "down" ? G.out.get(id) : G.inn.get(id)) || []) {
          if (!LINEAGE.has(e.kind)) continue;
          const nb = dir === "down" ? e.target : e.source;
          set.add(nb);
          if (full && !seen.has(nb)) { seen.add(nb); stack.push(nb); }
        }
      }
    }
    return finishActive(set, start, G);
  }
  // the lineage of one item worked out on graph G (a dataset: its thread in the chosen direction)
  function lineageOf(id, G) {
    const n = S.nodes.get(id), full = S.hl !== "direct";
    if (!n) return new Set();
    if (isTable(n)) return thread(id, S.threadDir, full, G);
    let start = [id];
    if (n.kind === "group") start = [id, ...n.members];
    else if (n.kind === "item" && holdsData(n.type)) start = [id, ...[...S.nodes.values()].filter(m => m.parent === id && isTable(m) && G.adj.has(m.id)).map(m => m.id)];
    return lineage(start, full, G);
  }
  // every relation the app knows, also between items that aren't on the map
  function fullGraph() {
    const out = new Map(), inn = new Map(), adj = new Map();
    const push = (m, k, e) => { let l = m.get(k); if (!l) m.set(k, l = []); l.push(e); };
    for (const e of S.edges.values()) { push(out, e.source, e); push(inn, e.target, e); push(adj, e.source, e); push(adj, e.target, e); }
    return {out, inn, adj};
  }
  // Show all relations of an item or dataset: its lineage (a dataset's thread, in the chosen
  // direction) is worked out on everything known and put on the map, ticking those items, then
  // highlighted. Focus mode keeps to what is focused.
  // Asking for a lineage on purpose (Show its lineage, a thread, pinning) while on Selected only:
  // switch to Full lineage so it can be seen.
  function ensureHighlight() {
    if (S.hl !== "none") return;
    S.hl = "full"; store.set("hl", S.hl);
    for (const o of document.querySelectorAll("[data-hl]")) o.setAttribute("aria-pressed", String(o.dataset.hl === "full"));
    toast("Highlighting is on again (Full lineage) to show the lineage you asked for.");
  }
  function revealLineage(id) {
    const n = S.nodes.get(id);
    if (!n) return;
    ensureHighlight();
    if (S.pinned && S.pinned !== id) S.pinned = id;
    if (S.focusMode) { select(id); return; }
    const set = lineageOf(id, fullGraph());
    let tables = false;
    for (const x of set) {
      const m = S.nodes.get(x);
      if (!m || m.kind === "group" || m.kind === "schema") continue;
      onMap(x, true);
      if (m.parent && S.nodes.has(m.parent)) onMap(m.parent, true);
      if (isTable(m)) tables = true;
    }
    if (tables) tablesOn();
    afterVisibility();
    select(id);
  }

  // ============================================================ reading items (lazy, cached by the app)
  function enqueue(itemId, refresh = false) {
    if (S.busy.has(itemId)) return;
    S.busy.set(itemId, "queued");
    S.queue.push({itemId, refresh});
    S.batch.total++;
    pump(); renderTreeSoon(); renderTitle(); requestDraw();
  }
  function pump() {
    while (S.running < S.concurrency && S.queue.length) {
      const job = S.queue.shift();
      S.running++; S.busy.set(job.itemId, "reading");
      if (S.sel === "item:" + job.itemId) renderDetails();
      requestDraw();
      runScan(job).finally(() => {
        S.running--; S.batch.done++;
        if (!S.queue.length && !S.running) S.batch = {total: 0, done: 0};
        pump(); renderTitle(); updateActivity();
      });
    }
    updateActivity();
  }
  async function runScan(job) {
    const wsId = S.ws && S.ws.id;
    try {
      const res = await api("/api/scan", {workspaceId: wsId, itemId: job.itemId, refresh: job.refresh});
      if (!S.ws || S.ws.id !== wsId) return;
      S.busy.delete(job.itemId);
      applyScan(res, S.quietReads.delete(job.itemId) ? "silent" : false);
      dataRev++;
      const pid = "item:" + job.itemId;
      if (S.pendingExpand.has(pid)) { const fo = S.pendingExpand.get(pid); S.pendingExpand.delete(pid); setTimeout(() => expandLake(pid, fo), 0); }
      for (const extra of res.alsoScanned || []) {
        if (S.scans.has(extra)) continue;
        try { applyScan(await api("/api/scan", {workspaceId: wsId, itemId: extra})); } catch { /* shown when selected */ }
      }
    } catch (err) {
      S.busy.delete(job.itemId);
      S.pendingExpand.delete("item:" + job.itemId);
      applyScan({itemId: job.itemId, status: "error", error: err.message, hint: err.hint || "", nodes: [], edges: [], unresolved: [], details: {}, summary: ""});
    } finally {
      S.busy.delete(job.itemId);
      if (S.ws && S.ws.id === wsId) { afterRead(wsId); emit("scan", job.itemId); }
    }
  }
  // A finished read rebuilds the map. When reads come back one after another (Read all), one rebuild takes in
  // all that came back meanwhile, after a pause four times as long as the last one took (0.1 to 1.5 s), so the
  // map keeps answering the mouse while the rest is read; the list on the left follows at most every 1.5 s.
  // A read on its own shows straight away.
  let readTimer = 0, readCost = 0, readAt = -Infinity, listTimer = 0, listAt = -Infinity;
  function afterRead(wsId) {
    if (readTimer) return;
    const wait = Math.max(0, readAt + clamp(readCost * 4, 100, 1500) - performance.now());
    readTimer = setTimeout(() => {
      readTimer = 0;
      if (!S.ws || S.ws.id !== wsId) return;
      const t0 = performance.now();
      rebuildView();
      renderDetails();
      renderTitle(); refreshLog();
      readAt = performance.now(); readCost = readAt - t0;
      if (!listTimer) listTimer = setTimeout(() => { listTimer = 0; listAt = performance.now(); renderTree(); }, Math.max(0, listAt + 1500 - performance.now()));
    }, wait);
  }
  function readAll(ids, refresh = false) {
    let n = 0;
    for (const itemId of ids) { if (refresh || !S.scans.has(itemId)) { enqueue(itemId, refresh); n++; } }
    if (!n) toast("Those have all been read already.");
  }
  function stopReading() {
    for (const job of S.queue) S.busy.delete(job.itemId);
    S.batch.total -= S.queue.length; S.queue = [];
    renderTreeSoon(); renderTitle(); updateActivity(); requestDraw();
  }

  // ============================================================ interaction
  function toWorld(ev) {
    const r = canvas.getBoundingClientRect(), sx = ev.clientX - r.left, sy = ev.clientY - r.top;
    return {sx, sy, x: (sx - S.view.x) / S.view.k, y: (sy - S.view.y) / S.view.k};
  }
  function hitNode(p) {
    for (let i = V.nodes.length - 1; i >= 0; i--) {
      const n = V.nodes[i];
      if (Math.abs(p.x - n.x) <= n.w / 2 + 3 && Math.abs(p.y - n.y) <= n.h / 2 + 3) return n;
    }
    return null;
  }
  function hitBadge(p) {
    const n = badgeNode();
    if (!n) return null;
    const b = badgeRect(n, S.view.k);
    return p.x >= b.x && p.x <= b.x + b.s && p.y >= b.y && p.y <= b.y + b.s ? n : null;
  }
  function hitEdge(p) {
    const tol = 6 / S.view.k;
    let best = null, bestD = tol;
    for (const e of V.edges) {
      if (e.kind === "structure") continue;
      const s = S.nodes.get(e.source), t = S.nodes.get(e.target);
      if (!s || !t) continue;
      const g = shapeOf(e, s, t);
      if (p.x < g.x0 - bestD || p.x > g.x1 + bestD || p.y < g.y0 - bestD || p.y > g.y1 + bestD) continue;   // too far from all of it
      const d = nearness(g, g.segs.length > 1 ? 8 : 16, p.x, p.y);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }
  function openUrl(n) { const u = linkOf(n); if (u) openExternal(u); }
  // Fabric can open its explorer with one table previewed (… > Copy URL next to the table), but doesn't
  // publish what those links look like. So the app learns the pattern from one such link: the workspace,
  // the item, the schema and the table in it become blanks, filled in for every other table.
  const escRe = v => String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function blankOut(url, value, mark) {
    if (!value) return {url, hit: false};
    let hit = false;
    for (const v of new Set([value, encodeURIComponent(value)])) {
      const re = new RegExp(`(^|[/=?&.:#]|%2[fF]|%3[dDaA]|%2[eE])${escRe(v)}(?=$|[/&?#.%])`, "gi");
      url = url.replace(re, (m, pre) => { hit = true; return pre + mark; });
    }
    return {url, hit};
  }
  function learnTableLink(url) {
    url = String(url || "").trim();
    if (!/^https:\/\//i.test(url)) return {error: "That doesn't look like a link. Paste the whole link copied from Fabric."};
    const tables = [...S.nodes.values()].filter(t => t.kind === "table" && S.nodes.has(t.parent));
    tables.sort((a, b) => (b.id === S.sel) - (a.id === S.sel));               // the selected table first
    for (const t of tables) {
      const p = S.nodes.get(t.parent);
      if (!p.itemId || !holdsData(p.type) || !url.toLowerCase().includes(String(p.itemId).toLowerCase())) continue;
      let r = blankOut(url, p.itemId, "{item}");
      r = blankOut(r.url, p.workspaceId, "{workspace}");
      const tb = blankOut(r.url, t.table || t.label, "{table}");
      if (!tb.hit) continue;
      const sc = t.schema ? blankOut(tb.url, t.schema, "{schema}") : tb;
      S.tableLinks[p.type] = sc.url; store.set("tableLinks", S.tableLinks);
      return {type: p.type, table: t};
    }
    return {error: "The app couldn't find one of its tables in that link. Copy the link of a table (… > Copy URL next to it), " +
      "in a lakehouse or warehouse the app has read, and paste it as it is."};
  }
  // a table's own link, if the app has learned the pattern for its kind of item
  function tableLink(t) {
    const p = t && S.nodes.get(t.parent), tpl = p && S.tableLinks[p.type];
    if (!tpl || !p.itemId) return "";
    const e = v => encodeURIComponent(v || "");
    let u = tpl.replace(/\{workspace\}/g, e(p.workspaceId)).replace(/\{item\}/g, e(p.itemId)).replace(/\{table\}/g, e(t.table || t.label));
    return t.schema ? u.replace(/\{schema\}/g, e(t.schema)) : u.replace(/\{schema\}(\.|\/|%2[eEfF])?/g, "");
  }
  const linkOf = n => !n ? "" : n.kind === "table" ? (tableLink(n) || n.url || "") : (n.url || "");

  canvas.addEventListener("contextmenu", ev => ev.preventDefault());
  // What moves when a node is dragged: the whole selection when the node is part of it, otherwise
  // the node. A lakehouse brings its column (tables, schema headings).
  // where a node sits inside a lakehouse column
  const rowKey = r => r.kind === "file" ? "~Files" : (r.schema || "Tables");
  const folderKey = f => f.sec === "files" ? "~Files" : String(f.sec || "").slice(2);
  const secRows = (lane, key) => lane.rows.filter(id => { const r = S.nodes.get(id); return r && rowKey(r) === key; });
  function laneSlot(n) {
    for (const lane of LANES) {
      if (lane.rows.includes(n.id)) return {lane, kind: "row", key: rowKey(n)};
      if (lane.sections.some(sc => sc.node === n.id)) return {lane, kind: "section", key: folderKey(n)};
    }
    return null;
  }
  // Where a dragged dataset (or folder) would go in its column: the place among the others, and the line to show it
  function slotInsert(pr) {
    const {lane, kind, key} = pr.slot, moving = new Set([...pr.movers, ...pr.followers].map(g => g.m.id));
    const head = pr.movers[0].m, x0 = head.x - head.w / 2, x1 = head.x + head.w / 2;
    if (kind === "row") {
      const cy = pr.movers.reduce((a, g) => a + g.m.y, 0) / pr.movers.length;
      const sib = secRows(lane, key).filter(id => !moving.has(id)).map(id => S.nodes.get(id)).sort((a, b) => a.y - b.y);
      let i = sib.findIndex(r => cy < r.y); if (i < 0) i = sib.length;
      const y = !sib.length ? cy : i === 0 ? sib[0].y - sib[0].h / 2 - 3 : i === sib.length ? sib[i - 1].y + sib[i - 1].h / 2 + 3
        : (sib[i - 1].y + sib[i - 1].h / 2 + sib[i].y - sib[i].h / 2) / 2;
      return {index: i, order: sib.map(r => r.id), y, x0, x1};
    }
    const secs = lane.sections.map(sc => {
      const f = sc.node && S.nodes.get(sc.node), first = !f && S.nodes.get(sc.first);
      return {key: f ? folderKey(f) : sc.label === "Files" ? "~Files" : sc.label, y: f ? f.y : first ? first.y - 15 : 0};
    }).filter(sc => sc.key !== key).sort((a, b) => a.y - b.y);
    let i = secs.findIndex(sc => head.y < sc.y); if (i < 0) i = secs.length;
    const bottom = Math.max(...lane.rows.filter(id => !moving.has(id)).map(id => { const r = S.nodes.get(id); return r.y + r.h / 2; }), head.y);
    return {index: i, order: secs.map(sc => sc.key), y: i < secs.length ? secs[i].y - 16 : bottom + 6, x0, x1};
  }
  function dragSet(n, ghost = null) {
    const pick = id => { const m = S.nodes.get(id); return {m, ox: m.x, oy: m.y}; };
    const parts = lane => [...lane.rows, ...lane.sections.filter(sc => sc.node).map(sc => sc.node)].filter(id => V.vis.has(id));
    if (ghost) return {movers: [], followers: parts(ghost).map(pick), okeys: [ghost.okey]};   // a lakehouse's later column, by its name
    const slot = laneSlot(n);
    const group = S.multi.has(n.id) && S.multi.size > 1 ? [...S.multi] : [n.id];
    const inSlot = id => { const m = S.nodes.get(id), s = m && slot ? laneSlot(m) : null; return !!s && s.lane === slot.lane && s.kind === slot.kind && s.key === slot.key; };
    if (slot && slot.kind === "row" && group.every(inSlot)) return {movers: group.map(pick), followers: [], slot};   // datasets of one folder: they move within it
    if (slot && slot.kind === "section" && group.length === 1) return {movers: [pick(n.id)], followers: secRows(slot.lane, slot.key).map(pick), slot};
    // several kinds of things (Shift+click): they move together, and a dataset or folder brings its lakehouse's column along
    const ghosts = new Set();
    const lift = id => { const m = S.nodes.get(id), s = m ? laneSlot(m) : null; if (!s) return id; if (s.lane.ghost) { ghosts.add(s.lane); return null; } return s.lane.id; };
    const set = new Set(group.map(lift).filter(id => id && V.vis.has(id)));
    const followers = new Set();
    for (const id of [...set]) for (const lane of LANES) {        // a lakehouse brings its column (its later columns stay)
      if (lane.id !== id || lane.ghost) continue;
      for (const r of parts(lane)) { followers.add(r); set.delete(r); }
    }
    for (const lane of ghosts) for (const r of parts(lane)) followers.add(r);
    return {movers: [...set].map(pick), followers: [...followers].filter(id => !set.has(id)).map(pick), okeys: [...ghosts].map(l => l.okey)};
  }
  // the name on top of a lakehouse's later column: that column (it stands for the lakehouse)
  function hitGhost(p) {
    for (const lane of LANES) {
      const r = lane.ghost && laneBox(lane);
      if (r && p.x >= r.pill.x0 && p.x <= r.pill.x1 && p.y >= r.pill.y0 && p.y <= r.pill.y1) return lane;
    }
    return null;
  }
  function nodesInBox(pr) {
    const k = S.view.k, x0 = (Math.min(pr.x0, pr.x1) - S.view.x) / k, x1 = (Math.max(pr.x0, pr.x1) - S.view.x) / k;
    const y0 = (Math.min(pr.y0, pr.y1) - S.view.y) / k, y1 = (Math.max(pr.y0, pr.y1) - S.view.y) / k;
    return V.nodes.filter(n => n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1).map(n => n.id);
  }
  canvas.addEventListener("pointerdown", ev => {
    const panButton = ev.button === 1 || ev.button === 2 || (ev.button === 0 && S.space);
    if (ev.button !== 0 && !panButton) return;
    canvas.focus({preventScroll: true});
    canvas.setPointerCapture(ev.pointerId);
    const p = toWorld(ev);
    const ghostOf = p => { const gl = hitGhost(p); return gl ? S.nodes.get(gl.id) : null; };
    if (panButton) { S.press = {type: "pan", sx: ev.clientX, sy: ev.clientY, vx: S.view.x, vy: S.view.y, moved: false, quiet: true, rnode: ev.button === 2 ? hitNode(p) || ghostOf(p) || hitHeading(p) : null}; return; }
    const badge = hitBadge(p);
    if (badge) { S.press = {type: "badge", node: badge}; return; }
    const hn = hitNode(p), ghost = hn ? null : hitGhost(p), n = hn || (ghost && S.nodes.get(ghost.id));
    const tg = hn && toggleOf(hn);
    if (tg && Math.hypot(p.x - tg.x, p.y - tg.y) <= tg.r + 3) { S.press = {type: "toggle", node: hn}; return; }
    if (n) { S.press = {type: "node", node: n, ghost, sx: ev.clientX, sy: ev.clientY, moved: false, ctrl: ev.ctrlKey || ev.metaKey, shift: ev.shiftKey}; return; }
    const edge = hitEdge(p);
    if (ev.shiftKey)
      S.press = {type: "box", x0: p.sx, y0: p.sy, x1: p.sx, y1: p.sy, add: ev.ctrlKey || ev.metaKey, edge, moved: false};
    else S.press = {type: "pan", edge, sx: ev.clientX, sy: ev.clientY, vx: S.view.x, vy: S.view.y, moved: false};
  });
  canvas.addEventListener("pointermove", ev => {
    const pr = S.press, p = toWorld(ev);
    canvas.classList.toggle("boxmode", ev.shiftKey);
    if (pr && pr.type === "node") {
      const dx = ev.clientX - pr.sx, dy = ev.clientY - pr.sy;
      if (!pr.moved && Math.hypot(dx, dy) < 4) return;
      if (!pr.moved) { Object.assign(pr, dragSet(pr.node, pr.ghost)); S.tween = null; }
      pr.moved = true; canvas.classList.add("dragging");
      const kx = dx / S.view.k, ky = dy / S.view.k;
      if (pr.slot) {                                          // inside a lakehouse column: up and down only
        for (const g of [...pr.movers, ...pr.followers]) { g.m.x = g.ox; g.m.y = g.oy + ky; }
        pr.insert = slotInsert(pr); pr.guides = [];
        requestDraw(); hideTip(); return;
      }
      const snap = S.opts.snap && !ev.altKey ? snapDrag(pr, kx, ky) : {sx: 0, sy: 0, guides: []};
      pr.guides = snap.guides;
      for (const g of [...pr.movers, ...pr.followers]) { g.m.x = g.ox + kx + snap.sx; g.m.y = g.oy + ky + snap.sy; }
      requestDraw();
      hideTip(); return;
    }
    if (pr && pr.type === "box") {
      pr.x1 = p.sx; pr.y1 = p.sy;
      if (!pr.moved && Math.hypot(pr.x1 - pr.x0, pr.y1 - pr.y0) < 4) return;
      pr.moved = true; BOXSET = new Set(nodesInBox(pr)); requestDraw(); hideTip(); return;
    }
    if (pr && pr.type === "pan") {
      const dx = ev.clientX - pr.sx, dy = ev.clientY - pr.sy;
      if (!pr.moved && Math.hypot(dx, dy) < 4) return;
      if (!pr.moved && glide) { glide = null; pr.vx = S.view.x - dx; pr.vy = S.view.y - dy; }   // it stops gliding and follows the mouse
      pr.moved = true; canvas.classList.add("dragging");
      S.view.x = pr.vx + dx; S.view.y = pr.vy + dy; requestDraw(); hideTip(); return;
    }
    const hn = hitNode(p), gl = hn ? null : hitGhost(p), ghost = gl && S.nodes.get(gl.id);
    const n = hn || ghost, e = n ? null : hitEdge(p), b = hitBadge(p), hd = n || e || b ? null : hitHeading(p);
    const hid = n ? n.id : (b ? b.id : null);
    if (hid !== S.hover || (e && e.id) !== S.hoverEdge) { S.hover = hid; S.hoverEdge = e ? e.id : null; markHover(); requestDraw(); }
    canvas.classList.toggle("pointing", !!(n || e || b || hd));
    if (b) showTip(ev, `<strong>Open in Fabric</strong><span>${esc(b.label)}</span>`);
    else if (ghost) showTip(ev, `<strong>${esc(ghost.label)}</strong><span>More of this lakehouse: its datasets that come in at this stage of the data flow. Click for the lakehouse; drag to move this column.</span>`);
    else if (n) {
      const tg = toggleOf(n);
      if (tg && Math.hypot(p.x - tg.x, p.y - tg.y) <= tg.r + 3)
        showTip(ev, tg.open ? "<strong>Collapse</strong><span>Take its datasets off the map</span>" : "<strong>Expand</strong><span>Show its datasets on the map</span>");
      else showTip(ev, tipFor(n));
    }
    else if (e) showTip(ev, tipForEdge(e));
    else if (hd) showTip(ev, `<strong>${esc(hd.fullName)}</strong><span>Right-click to show or hide its datasets and their columns</span>`);
    else hideTip();
  });
  const endPress = ev => {
    const pr = S.press; S.press = null; BOXSET = null; canvas.classList.remove("dragging");
    if (!pr) return;
    if (pr.type === "badge") { openUrl(pr.node); return; }
    if (pr.type === "toggle") { toggleNode(pr.node); return; }
    if (pr.type === "box") {
      if (pr.moved) { selectMany(nodesInBox(pr), pr.add); return; }
      if (pr.edge) { selectEdge(pr.edge); return; }
      requestDraw(); return;
    }
    if (pr.moved) {
      if (pr.type === "node" && pr.slot) {                    // dropped inside its column: take that place, the others make room
        const ins = slotInsert(pr), order = [...ins.order];
        const keep = (list, old) => [...list, ...(old || []).filter(k => !list.includes(k))];   // the order in its other columns stays
        if (pr.slot.kind === "row") {
          const mv = pr.movers.slice().sort((a, b) => a.oy - b.oy).map(g => g.m.id), key = `${pr.slot.lane.id}|${pr.slot.key}`;
          order.splice(ins.index, 0, ...mv);
          S.rowOrder.set(key, keep(order, S.rowOrder.get(key)));
          for (const id of mv) moves().delete(id);
        } else {
          order.splice(ins.index, 0, pr.slot.key);
          S.secOrder.set(pr.slot.lane.id, keep(order, S.secOrder.get(pr.slot.lane.id)));
        }
        layoutStructured(true);
        return;
      }
      if (pr.type === "node") {                      // remember the move relative to the tidy arrangement (snap included)
        const g0 = pr.movers[0] || pr.followers[0], dx = g0 ? g0.m.x - g0.ox : 0, dy = g0 ? g0.m.y - g0.oy : 0;
        const off = moves(), add = key => { const o = off.get(key) || {dx: 0, dy: 0}; off.set(key, {dx: o.dx + dx, dy: o.dy + dy}); };
        const later = pr.okeys || [];                       // a lakehouse's later columns: kept under their own key
        for (const k of later) add(k);
        for (const g of pr.movers) add(g.m.id);
        S.lastDropped = new Set([...pr.movers, ...(later.length ? pr.followers : [])].map(g => g.m.id));   // it takes the spot; what was there moves aside
        if (S.opts.snap) layoutStructured(true); else requestDraw();       // nudged apart if it landed on something
      }
      return;
    }
    if (pr.quiet) { if (pr.rnode) openMenu(pr.rnode, ev.clientX, ev.clientY); return; }
    if (pr.type === "node") {
      const n = pr.node;
      if (pr.ctrl) { openUrl(n); return; }
      if (pr.shift) { toggleInSelection(n.id); return; }
      if (n.kind === "group") { toggleGroupOnMap(n.id); select(n.id, false); return; }
      select(n.id);
      return;
    }
    if (pr.edge) { selectEdge(pr.edge); return; }
    if (ev.type === "pointerup") clearSelection();
  };
  canvas.addEventListener("pointerup", endPress);
  canvas.addEventListener("pointercancel", () => { S.press = null; BOXSET = null; canvas.classList.remove("dragging"); requestDraw(); });
  canvas.addEventListener("pointerleave", () => { if (!S.press) { S.hover = null; S.hoverEdge = null; hideTip(); markHover(); requestDraw(); } });
  canvas.addEventListener("dblclick", ev => {
    const n = hitNode(toWorld(ev));
    if (n && S.active) fit(true, S.active);
  });
  canvas.addEventListener("wheel", ev => {
    ev.preventDefault(); closeMenu(); glide = null;
    const p = toWorld(ev), f = Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0016));
    const k = clamp(S.view.k * f, 0.12, 3);
    S.view = {k, x: p.sx - p.x * k, y: p.sy - p.y * k};
    requestDraw();
  }, {passive: false});
  canvas.addEventListener("keydown", ev => {
    if (ev.key === "+" || ev.key === "=") zoomBy(1.2);
    else if (ev.key === "-") zoomBy(1 / 1.2);
  });
  function zoomBy(f) { glide = null; const k = clamp(S.view.k * f, 0.12, 3); S.view = {k, x: W / 2 - (W / 2 - S.view.x) / S.view.k * k, y: H / 2 - (H / 2 - S.view.y) / S.view.k * k}; requestDraw(); }

  // the tip follows the mouse; its content (and its size) only changes when its text does
  const tip = $("#tip");
  let tipHtml = "", tipW = 0, tipH = 0;
  function showTip(ev, html) {
    const r = $("#stage").getBoundingClientRect();
    if (tip.hidden || html !== tipHtml) { tip.innerHTML = html; tip.hidden = false; tipHtml = html; tipW = tip.offsetWidth; tipH = tip.offsetHeight; }
    const x = ev.clientX - r.left + 14, y = ev.clientY - r.top + 16;
    tip.style.left = Math.min(x, r.width - tipW - 8) + "px";
    tip.style.top = Math.min(y, r.height - tipH - 8) + "px";
  }
  function hideTip() { if (!tip.hidden) tip.hidden = true; }
  function tipFor(n) {
    if (n.kind === "group") return `<strong>${esc(n.label)}</strong><span>${n.members.length} items. Click to ${groupAllOn(n) ? "take them off the map" : "put them all on the map"}.</span>`;
    if (n.kind === "table" || n.kind === "file") return `<strong>${esc(n.fullName || n.label)}</strong><span>${n.kind === "table" ? "Table" : "Folder"}. Click to see what writes and reads it.</span>`;
    if (n.kind === "missing" || n.kind === "external") return `<strong>${esc(n.label)}</strong><span>${esc(n.note || "")}</span>`;
    const st = state(n), sc = S.scans.get(n.itemId);
    const what = st === "none" ? "Not read yet. Click to read it." : st === "busy" ? "Reading…" : st === "err" ? "Couldn't be read. Click for the reason." : sc ? esc(sc.summary || "") : "";
    return `<strong>${esc(n.label)}</strong><span>${esc(typeName(n.type))}${n.external ? ` in ${esc(n.workspaceName)}` : ""}. ${what}<br>Ctrl+click opens it in Fabric.</span>`;
  }
  function linkSentence(kind, s, t) {
    const a = s.label || "?", b = t.label || "?";
    return kind === "read" ? `${b} reads ${a}` : kind === "model_source" ? `${b} uses ${a}` : kind === "report_model" ? `${b} is built on ${a}`
      : kind === "shortcut" ? `${b} is a shortcut to ${a}` : `${a} ${EDGE[kind] ? EDGE[kind].verb : "links to"} ${b}`;
  }
  function tipForEdge(e) {
    const s = S.nodes.get(e.source), t = S.nodes.get(e.target);
    const ev = e.members.flatMap(m => m.evidence || []);
    return `<strong>${esc(linkSentence(e.kind, s, t))}</strong><span>${ev.length ? esc(ev[0].where) + (ev.length > 1 ? ` and ${ev.length - 1} more` : "") : ""}. Click for details.</span>`;
  }

  // ============================================================ map controls
  // the group's items that a tickbox counts (SQL endpoints only when grouping by folder)
  const groupItems = g => g.members.filter(m => { const n = S.nodes.get(m); return n && (n.type !== "SQLEndpoint" || S.groupMode === "folder"); });
  const groupAllOn = g => { const list = groupItems(g); return list.length > 0 && list.every(m => V.vis.has(m)); };
  function toggleGroupOnMap(gid) { const g = S.nodes.get(gid); if (g) setGroupOnMap(gid, !groupAllOn(g)); }
  function onMap(id, on) {
    if (on) { S.hidden.delete(id); S.shown.add(id); } else { S.hidden.add(id); S.shown.delete(id); }
    if (S.focusMode) {                                      // ticking inside focus adds to it, unticking takes out
      if (on) { S.focusMode.add(id); S.focusExtra.add(id); S.focusOut.delete(id); const n = S.nodes.get(id); if (n && n.parent) S.focusMode.add(n.parent); }
      else { S.focusMode.delete(id); S.focusOut.add(id); S.focusExtra.delete(id); }
    }
  }
  // Focus mode keeps to the lineage of one item (the pinned one, else the selection): worked out on
  // everything known, so it shows also what isn't ticked, and worked out again when Direct links /
  // Full lineage or a dataset's direction changes. Your tickboxes are left as they are.
  const withParents = set => { const out = new Set(set); for (const id of set) { const n = S.nodes.get(id); if (n && n.parent && S.nodes.has(n.parent)) out.add(n.parent); } return out; };
  function focusLineage(anchor) { const G = fullGraph(), set = new Set(); for (const a of anchor) for (const x of lineageOf(a, G)) set.add(x); return set; }
  function enterFocus(set) {
    let anchor = null, src = set || null;
    if (!src) {
      if (S.selEdge) src = S.active;
      else {
        anchor = S.pinned ? [S.pinned] : S.multi.size > 1 ? [...S.multi] : S.sel ? [S.sel] : null;
        src = anchor ? focusLineage(anchor) : null;
      }
    }
    if (!src || !src.size) { toast("Select something first: focus mode keeps to its lineage."); return; }
    S.focusAnchor = anchor; S.focusExtra = new Set(); S.focusOut = new Set();
    S.focusMode = withParents(src);
    afterVisibility();
    setTimeout(() => fit(true), 480);                       // after the map has rearranged
  }
  function refreshFocus() {
    if (!S.focusMode || !S.focusAnchor) return;
    const set = focusLineage(S.focusAnchor);
    for (const x of S.focusExtra) set.add(x);
    for (const x of S.focusOut) set.delete(x);
    S.focusMode = withParents(set);
    afterVisibility();
    setTimeout(() => fit(true), 480);
  }
  function leaveFocus() {
    if (!S.focusMode) return;
    S.focusMode = null; S.focusAnchor = null; S.focusExtra = new Set(); S.focusOut = new Set();
    afterVisibility();
  }
  // the lakehouses (in this workspace) holding the tables and folders an item reads or writes
  function lakesOf(id) {
    const out = new Set();
    for (const e of S.edges.values()) {
      const other = e.source === id ? e.target : e.target === id ? e.source : null;
      const t = other && S.nodes.get(other);
      const p = t && isTable(t) && S.nodes.get(t.parent);
      if (p && p.kind === "item" && !p.external) out.add(p.id);
    }
    return out;
  }
  // putting an item on the map also brings back the lakehouses its tables live in, so its links show
  function showWithLakes(id) {
    if (AWAY.has(id)) tablesOn();                       // off the map with its folders: it comes back with its datasets
    onMap(id, true);
    for (const l of lakesOf(id)) onMap(l, true);
    for (const e of S.edges.values()) {                 // and the tables it reads and writes, even if taken off before
      const o = e.source === id ? e.target : e.target === id ? e.source : null;
      const t = o && S.nodes.get(o);
      if (!isTable(t)) continue;
      S.hidden.delete(o);
      if (S.focusMode) { S.focusMode.add(o); S.focusExtra.add(o); if (t.parent) S.focusMode.add(t.parent); }
    }
  }
  function tablesOn() { if (!S.opts.tables) { S.opts.tables = true; store.set("opts", S.opts); const box = document.querySelector('[data-opt="tables"]'); if (box) box.checked = true; } }
  function lakeData(lid) { const lh = S.nodes.get(lid); if (!lh) return []; const {tables, folders} = lakeLists(lh); return [...tables, ...folders]; }
  // The same datasets in no particular order, for the + / − on the map: while a frame is drawn, the datasets
  // of every lakehouse are gathered once (one pass over all nodes) and each lakehouse's list is kept for that frame.
  let kidsFrame = -1, kids = new Map();
  function lakeItems(lid) {
    const lh = S.nodes.get(lid);
    if (!lh) return [];
    if (DRAWING && lh._itemsAt === FRAME) return lh._items;
    if (DRAWING && kidsFrame !== FRAME) {
      kids = new Map(); kidsFrame = FRAME;
      for (const m of S.nodes.values()) if (m.parent && isTable(m)) { let l = kids.get(m.parent); if (!l) kids.set(m.parent, l = []); l.push(m); }
    }
    const sc = S.scans.get(lh.itemId), d = (sc && sc.status === "ok" && sc.details) || {}, out = new Set();
    for (const id of [...(d.tables || []), ...(d.folders || [])]) { const m = S.nodes.get(id); if (m) out.add(m); }
    if (DRAWING) { for (const m of kids.get(lid) || []) out.add(m); }
    else for (const m of S.nodes.values()) if (m.parent === lid && isTable(m)) out.add(m);
    const list = [...out];
    if (DRAWING) { lh._itemsAt = FRAME; lh._items = list; }
    return list;
  }
  function readQuietly(n) { if (n && n.kind === "item" && !n.external && n.scannable && !S.scans.has(n.itemId) && !S.busy.has(n.itemId)) { S.quietReads.add(n.itemId); enqueue(n.itemId); } }
  // forget every choice made under a lakehouse: Folders, Contents, folder names, single datasets
  function resetLake(lid) {
    S.contents.delete(lid); S.folderMode.delete(lid);
    for (const k of [...S.folderVis.keys()]) if (k.startsWith(`fold:${lid}|`)) S.folderVis.delete(k);
    for (const d of lakeData(lid)) { S.shown.delete(d.id); S.hidden.delete(d.id); }
  }
  // The lakehouse's own tickbox overrides everything under it. On: the lakehouse, Folders, Contents,
  // every folder and every dataset. Off: all of it off. A very big lakehouse asks first.
  function cascadeLake(lid, on) {
    const lh = S.nodes.get(lid);
    if (!lh) return;
    const data = lakeData(lid);
    if (!on) { resetLake(lid); onMap(lid, false); afterVisibility(); return; }
    if (data.length > S.bigCascade && !window.confirm(`Put all ${data.length} tables and folders of ${lh.label} on the map?\n\nCancel puts only ${lh.label} itself on the map.`)) {
      onMap(lid, true); afterVisibility(); return;
    }
    resetLake(lid);
    onMap(lid, true); S.contents.add(lid); S.folderMode.add(lid);
    for (const d of data) onMap(d.id, true);
    for (const k of new Set(data.map(secKeyOf))) S.folderVis.set(folderId(lid, k), true);
    tablesOn(); readQuietly(lh);
    afterVisibility();
  }
  function afterVisibility() { rebuildView(); renderTree(); renderDetails(); renderTitle(); renderColumns(); }
  // tables and folders: ticking one puts it (and its lakehouse) on the map, unticking takes it off
  function setDataOnMap(ids, on) {
    for (const id of ids) {
      const n = S.nodes.get(id);
      if (!n) continue;
      onMap(id, on);
      if (on && n.parent && S.nodes.has(n.parent)) onMap(n.parent, true);
    }
    if (on && !S.opts.tables) { S.opts.tables = true; store.set("opts", S.opts); const box = document.querySelector('[data-opt="tables"]'); if (box) box.checked = true; }
    afterVisibility();
  }
  function setNodeOnMap(id, on) {
    const n = S.nodes.get(id);
    if (!n) return;
    if (n.kind === "schema") { S.folderVis.set(id, on); afterVisibility(); }
    else if (isTable(n)) setDataOnMap([id], on);
    else if (n.kind === "item" && holdsData(n.type) && !n.external) cascadeLake(id, on);
    else setItemOnMap(id, on);
  }
  // ---- + / − on the map: a lakehouse opens into its folders and datasets, a folder into its datasets
  // open: all its datasets are on the map. A lakehouse that hasn't been read never is: its datasets aren't loaded yet.
  const lakeOpen = lid => {
    const lh = S.nodes.get(lid);
    if (!lh || (!lh.external && lh.scannable && !S.scans.has(lh.itemId))) return false;
    if (S.contents.has(lid)) return true;
    const d = lakeItems(lid);
    return d.length > 0 && d.every(x => V.vis.has(x.id));
  };
  function folderIds(fid) { const f = S.nodes.get(fid); return f ? lakeData(f.parent).filter(t => secKeyOf(t) === f.sec).map(t => t.id) : []; }
  const folderOpen = fid => {                               // with Linked tables only, its linked datasets are what counts
    const f = S.nodes.get(fid);
    if (!f) return false;
    let ids = lakeItems(f.parent).filter(t => secKeyOf(t) === f.sec).map(t => t.id);
    if (S.linkedOnly.has(f.parent)) ids = ids.filter(id => LINKED.has(id));
    return ids.length > 0 && ids.every(id => V.vis.has(id));
  };
  // + on a lakehouse: read it if needed, then its folders with all their datasets (a very big one
  // asks first; "no" shows just the folders, each with its own +). foldersOnly: just the folders.
  function expandLake(lid, foldersOnly = false) {
    const lh = S.nodes.get(lid);
    if (!lh) return;
    S.linkedOnly.delete(lid);                               // "all datasets" / "folders only" ask for exactly that
    onMap(lid, true);
    if (lh.external) { setDataOnMap(lakeData(lid).map(d => d.id), true); return; }
    if (!S.scans.has(lh.itemId)) {                          // load it first; this continues when the read is done
      S.pendingExpand.set(lid, foldersOnly);
      if (!S.busy.has(lh.itemId) && lh.scannable) { S.quietReads.add(lh.itemId); enqueue(lh.itemId); }
      afterVisibility(); return;
    }
    const data = lakeData(lid);
    S.folderMode.add(lid);
    for (const k of [...S.folderVis.keys()]) if (k.startsWith(`fold:${lid}|`)) S.folderVis.delete(k);
    for (const k of new Set(data.map(secKeyOf))) S.folderVis.set(folderId(lid, k), true);
    if (!foldersOnly && !(data.length > S.bigCascade && !window.confirm(`Show all ${data.length} tables and folders of ${lh.label}?\n\nCancel shows only its folders; use + on a folder to open it.`))) {
      S.contents.add(lid);
      for (const d of data) onMap(d.id, true);
      tablesOn();
    } else {                                                // folders only: each folder collapsed, + opens it
      S.contents.delete(lid);
      for (const d of data) onMap(d.id, false);
    }
    afterVisibility();
  }
  // − on a lakehouse: its folders and every dataset off the map (links then point at the lakehouse)
  // Linked tables only, for one lakehouse. On: its datasets that have a known link are put on the map,
  // and the filter keeps only the ones with a line to something on the map.
  function setLinkedOnly(lid, on) {
    if (on) {
      S.linkedOnly.add(lid);
      const known = new Set();
      for (const e of S.edges.values()) { known.add(e.source); known.add(e.target); }
      for (const d of lakeData(lid)) if (known.has(d.id)) onMap(d.id, true);
      onMap(lid, true); tablesOn();
    } else S.linkedOnly.delete(lid);
    afterVisibility();
  }
  function collapseLake(lid) {
    S.linkedOnly.delete(lid);
    const data = lakeData(lid);
    resetLake(lid);
    for (const d of data) onMap(d.id, false);
    afterVisibility();
  }
  function toggleNode(n) {
    if (n.kind === "schema") { const open = folderOpen(n.id); S.folderVis.set(n.id, true); setDataOnMap(folderIds(n.id), !open); return; }
    if (lakeOpen(n.id)) collapseLake(n.id); else expandLake(n.id);
  }
  // where the + / − sits on a node, in map coordinates (only when readable)
  function toggleOf(n) {
    if (S.view.k < 0.42 || !V.vis.has(n.id)) return null;
    if (n.kind === "item" && n.type === "Lakehouse") return {x: n.x + n.w / 2 - n.h * 0.21, y: n.y, r: 7.5, open: lakeOpen(n.id)};
    if (n.kind === "item" && n.type === "Warehouse") return {x: n.x + n.w / 2 - 14, y: n.y, r: 7, open: lakeOpen(n.id)};
    if (n.kind === "schema") return {x: n.x + n.w / 2 - 11, y: n.y, r: 6.5, open: folderOpen(n.id)};
    return null;
  }
  // a table's columns under its name: used by a model = dot and bold, hidden in the model = italic
  function drawCols(n, x, y, col) {
    ctx.save(); ctx.setLineDash([]);
    ctx.strokeStyle = rgba(col, 0.5); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + 4, y + 24.5); ctx.lineTo(x + n.w - 4, y + 24.5); ctx.stroke();
    ctx.textBaseline = "middle";
    const list = n._cols, loaded = S.colCache.has(colKey(n)), rowY = i => y + 30 + i * 15 + 7;
    if (!loaded || !list.length) {
      ctx.font = F.tiny; ctx.fillStyle = C.muted; ctx.textAlign = "left";
      ctx.fillText(!loaded ? "Reading its columns…" : S.colsOnMap.get(n.id) === "used" ? "No column shown by a model read so far" : "No columns found", x + 10, rowY(0));
    }
    list.slice(0, COLS_MAX).forEach((c, i) => {
      const ry = rowY(i), font = F.col[(c.hidden ? 2 : 0) + (c.used ? 1 : 0)];
      if (c.used) { ctx.beginPath(); ctx.arc(x + 8, ry, 2.4, 0, 7); ctx.fillStyle = C.serve; ctx.fill(); }
      ctx.textAlign = "left"; ctx.font = font; ctx.fillStyle = c.hidden ? C.muted : C.ink;
      ctx.fillText(fitText(c.name, n.w - measure(c.type, F.tiny) - 34, font), x + 15, ry);
      ctx.textAlign = "right"; ctx.font = F.tiny; ctx.fillStyle = C.muted; ctx.fillText(c.type, x + n.w - 8, ry);
    });
    if (list.length > COLS_MAX) { ctx.textAlign = "left"; ctx.font = F.tiny; ctx.fillStyle = C.muted; ctx.fillText(`+ ${list.length - COLS_MAX} more in the Table content tab`, x + 15, rowY(COLS_MAX)); }
    ctx.restore();
  }
  // the pin badge of the pinned highlight: a dark disc with a pin
  function drawPin(cx, cy) {
    ctx.save(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(cx, cy, 10, 0, 7); ctx.fillStyle = C.ink; ctx.fill();
    ctx.strokeStyle = C.card; ctx.fillStyle = C.card; ctx.lineWidth = 1.6; ctx.lineCap = "round";
    ctx.beginPath(); ctx.arc(cx + 1.5, cy - 2.5, 3.2, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(cx + 0.5, cy - 0.5); ctx.lineTo(cx - 4, cy + 5); ctx.stroke();
    ctx.restore();
  }
  function drawToggle(n) {
    const t = toggleOf(n);
    if (!t) return;
    ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, 7); ctx.fillStyle = C.card; ctx.fill();
    ctx.lineWidth = 1.2; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(t.x - t.r * 0.5, t.y); ctx.lineTo(t.x + t.r * 0.5, t.y);
    if (!t.open) { ctx.moveTo(t.x, t.y - t.r * 0.5); ctx.lineTo(t.x, t.y + t.r * 0.5); }
    ctx.lineWidth = 1.5; ctx.stroke();
  }
  // the Folders option of a lakehouse: its schemas / Tables / Files as nodes on the map
  function setFolders(id, on) {
    const n = S.nodes.get(id);
    if (!n) return;
    for (const k of [...S.folderVis.keys()]) if (k.startsWith(`fold:${id}|`)) S.folderVis.delete(k);
    if (on) {
      S.folderMode.add(id); S.treeDD.add(id); onMap(id, true);
      for (const k of new Set(lakeData(id).map(secKeyOf))) S.folderVis.set(folderId(id, k), true);
      readQuietly(n);
    } else S.folderMode.delete(id);
    afterVisibility();
  }
  const visBox = (id, label) => `<input type="checkbox" class="vis" data-vis="${esc(id)}" ${V.vis.has(id) ? "checked" : ""} title="On the map" aria-label="${esc(label)} on the map">`;
  const mixBox = (attr, key, ids, label) => { const on = ids.filter(id => V.vis.has(id)).length;
    return `<input type="checkbox" class="vis" data-${attr}="${esc(key)}" ${ids.length && on === ids.length ? "checked" : ""} data-mixed="${on > 0 && on < ids.length}" title="Put all of them on the map, or take them all off" aria-label="${esc(label)} on the map">`; };
  // the tables or folders of one section of a lakehouse's contents ("<lakehouse id>|t:<schema>" or "|files")
  function sectionIds(key) {
    const [lid, part] = [key.slice(0, key.lastIndexOf("|")), key.slice(key.lastIndexOf("|") + 1)];
    const lh = S.nodes.get(lid);
    if (!lh) return [];
    const {tables, folders} = lakeLists(lh);
    if (part === "files") return folders.map(f => f.id);
    const schema = part.slice(2);
    return tables.filter(t => schema === "Tables" || (t.schema || "dbo") === schema).map(t => t.id);
  }
  function setItemOnMap(id, on) { if (on) showWithLakes(id); else onMap(id, false); afterVisibility(); }
  function setGroupOnMap(gid, on) {
    const g = S.nodes.get(gid);
    if (!g) return;
    for (const m of g.members) {
      const n = S.nodes.get(m);
      if (!n || (on && n.type === "SQLEndpoint" && S.groupMode !== "folder")) continue;
      if (on) showWithLakes(m); else { if (holdsData(n.type)) resetLake(m); onMap(m, false); }
    }
    if (on) S.expanded.add(gid); else S.expanded.delete(gid);
    afterVisibility();
  }
  function showAllItems(on) {
    for (const n of S.nodes.values()) if (n.kind === "item" && !n.external && (!on || n.type !== "SQLEndpoint")) { if (!on && holdsData(n.type)) resetLake(n.id); onMap(n.id, on); }
    if (!on) {                                   // and everything that was put on the map on its own
      S.expanded.clear();
      for (const n of S.nodes.values()) if (isTable(n) || n.kind === "external" || n.kind === "missing" || n.external) S.shown.delete(n.id);
    }
    afterVisibility();
  }
  function setContents(id, on) {
    const n = S.nodes.get(id);
    if (!n) return;
    const data = lakeData(id);
    if (on) {
      if (data.length > S.bigCascade && !window.confirm(`Put all ${data.length} tables and folders of ${n.label} on the map?`)) { renderTree(); return; }
      S.contents.add(id); S.treeDD.add(id); onMap(id, true);
      for (const d of data) onMap(d.id, true);
      tablesOn();
      if (n.kind === "item" && !n.external && !S.scans.has(n.itemId)) enqueue(n.itemId);
    } else {
      S.contents.delete(id);
      for (const d of data) onMap(d.id, false);
    }
    afterVisibility();
  }

  // ---- Table content tab: a table's column names, read when asked for
  function setLeftTab(tab) {
    S.leftTab = tab;
    for (const b of document.querySelectorAll("[data-tab]")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
    $("#paneStructure").hidden = tab !== "structure"; $("#paneColumns").hidden = tab !== "columns"; $("#paneDatasets").hidden = tab !== "datasets";
    renderDatasets();
    if (document.body.classList.contains("no-left")) { document.body.classList.remove("no-left"); $("#toggleLeft").setAttribute("aria-pressed", "true"); requestAnimationFrame(resize); }
    renderColumns();
  }
  function showColumns(id) { if (!S.nodes.get(id)) return; S.colTarget = id; setLeftTab("columns"); }

  // ---- Datasets tab: every known table and folder, and which notebooks use it
  // Scope "map": the notebooks on the map now; "all": every notebook read so far. Tables written,
  // read or maintained by a notebook in scope are in use; the rest aren't (by those notebooks).
  function datasetView() {
    const nbs = new Set();
    for (const n of S.nodes.values()) if (n.kind === "item" && !n.external && n.type === "Notebook" && (S.dsScope === "all" || V.vis.has(n.id))) nbs.add(n.id);
    const use = new Map();
    const get = id => { let u = use.get(id); if (!u) use.set(id, u = {w: new Set(), r: new Set(), m: new Set(), o: new Set()}); return u; };
    for (const e of S.edges.values()) {
      const pick = {read: ["source", "target", "r"], write: ["target", "source", "w"], maintain: ["target", "source", "m"], model_source: ["source", "target", "o"]}[e.kind];
      if (!pick) continue;
      const d = S.nodes.get(e[pick[0]]), a = S.nodes.get(e[pick[1]]);
      if (!d || !a || !isTable(d)) continue;
      if (a.type === "Notebook") { if (nbs.has(a.id)) get(d.id)[pick[2] === "o" ? "r" : pick[2]].add(a.id); }
      else get(d.id).o.add(a.id);
    }
    const all = [...S.nodes.values()].filter(isTable);
    const direct = n => { const u = use.get(n.id); return !!u && (u.w.size + u.r.size + u.m.size) > 0; };
    const usedFiles = all.filter(n => n.kind === "file" && direct(n));
    const inside = n => n.kind === "file" ? usedFiles.filter(f => f !== n && f.parent === n.parent && f.label.toLowerCase().startsWith(n.label.toLowerCase() + "/")) : [];
    const used = n => direct(n) || inside(n).length > 0;
    const listed = all.filter(n => S.dsFilter === "all" || (S.dsFilter === "used") === used(n));
    const groups = new Map();
    for (const n of listed.sort(byLabel)) { const k = n.parent || "?"; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(n); }
    return {use, used, direct, inside, all, listed, groups, nbs};
  }
  function renderDatasets() {
    if (S.leftTab !== "datasets") return;
    const box = $("#dsBody");
    if (!S.ws) { box.innerHTML = ""; return; }
    const dv = datasetView();
    const items = [...S.nodes.values()].filter(n => n.kind === "item" && !n.external);
    const nbs = items.filter(n => n.type === "Notebook"), lakes = items.filter(n => n.type === "Lakehouse");
    const readNb = nbs.filter(n => S.scans.has(n.itemId)).length, readLh = lakes.filter(n => S.scans.has(n.itemId)).length;
    const nUsed = dv.all.filter(dv.used).length, nUnused = dv.all.length - nUsed;
    const scopeTxt = S.dsScope === "all" ? "any notebook read so far" : "the notebooks on the map";
    const names = set => [...set].map(id => (S.nodes.get(id) || {}).label || id).sort().join(", ");
    const medal = n => { const t = String((n && n.label) || "").toLowerCase(); return t.includes("bronze") ? 0 : t.includes("silver") ? 1 : t.includes("gold") ? 2 : 3; };
    const order = [...dv.groups.keys()].sort((a, b) => {
      const pa = S.nodes.get(a), pb = S.nodes.get(b), xa = !pa || pa.kind !== "item" || pa.external, xb = !pb || pb.kind !== "item" || pb.external;
      return xa - xb || medal(pa) - medal(pb) || String((pa || {}).label).localeCompare(String((pb || {}).label));
    });
    const chip = (cls, n, word, set) => n ? `<span class="u ${cls}" title="${esc(word)}: ${esc(names(set))}">${{w: "writes", r: "reads", m: "maint."}[cls]} ${n}</span>` : "";
    const row = n => {
      const u = dv.use.get(n.id) || {w: new Set(), r: new Set(), m: new Set(), o: new Set()}, isUsed = dv.used(n);
      const short = t => ({SemanticModel: "model", DataPipeline: "pipeline", SparkJobDefinition: "Spark job", Dataflow: "dataflow"}[t] || typeName(t).toLowerCase());
      const other = u.o.size ? `<span class="u o" title="Used by ${esc(names(u.o))}">${u.o.size === 1 ? esc(short((S.nodes.get([...u.o][0]) || {}).type)) : `${u.o.size} other items`}</span>` : "";
      const sub = !dv.direct(n) && isUsed ? `<span class="u r" title="In use inside: ${esc(dv.inside(n).map(f => f.label.replace(/^Files\//, "")).join(", "))}">used inside</span>` : "";
      return `<li class="ds-row${isUsed ? "" : " unused"}">${visBox(n.id, n.label)}<button class="row" data-node="${esc(n.id)}" title="${esc(n.fullName || n.label)}">${n.kind === "file" ? FOLDER_SVG : TABLE_SVG}<span class="nm">${esc(n.kind === "file" ? n.label.replace(/^Files\//, "") : n.label)}</span></button>
        <span class="uses">${chip("w", u.w.size, "Written by", u.w)}${chip("r", u.r.size, "Read by", u.r)}${chip("m", u.m.size, "Maintained by", u.m)}${sub}${isUsed ? "" : `<span class="u none">not used</span>`}${other}</span></li>`;
    };
    let html = `<div class="d-type">Datasets</div><h2 class="cols-title">Tables and folders in use</h2>
      <div class="ds-ctrl"><div class="seg" role="group" aria-label="Which notebooks count">
        <button data-dsscope="map" aria-pressed="${S.dsScope === "map"}" title="Only the notebooks on the map now">On the map (${dv.nbs.size && S.dsScope === "map" ? dv.nbs.size : nbs.filter(n => V.vis.has(n.id)).length})</button>
        <button data-dsscope="all" aria-pressed="${S.dsScope === "all"}" title="Every notebook read so far">All notebooks (${nbs.length})</button></div>
      <div class="seg" role="group" aria-label="Show">
        <button data-dsfilter="all" aria-pressed="${S.dsFilter === "all"}">All ${dv.all.length}</button>
        <button data-dsfilter="used" aria-pressed="${S.dsFilter === "used"}">In use ${nUsed}</button>
        <button data-dsfilter="unused" aria-pressed="${S.dsFilter === "unused"}">Not used ${nUnused}</button></div></div>
      <p class="ds-sum">${nUsed} of ${dv.all.length} are written, read or maintained by ${esc(scopeTxt)}.</p>`;
    if (readNb < nbs.length || readLh < lakes.length)
      html += `<p class="d-note">Based on ${readNb} of ${nbs.length} notebooks and ${readLh} of ${lakes.length} lakehouses read. A lakehouse's unused tables only show up once it has been read.
        ${readNb < nbs.length ? `<button class="btn small" data-readall="Notebook">Read the other ${nbs.length - readNb} notebooks</button>` : ""}
        ${readLh < lakes.length ? `<button class="btn small" data-readall="Lakehouse">Read the other ${lakes.length - readLh} lakehouses</button>` : ""}</p>`;
    if (dv.listed.length) html += `<div class="d-actions"><button class="btn small" data-dsall="1" title="Put every table and folder listed here on the map">Put listed on the map</button><button class="btn small" data-dsall="0" title="Take every table and folder listed here off the map">Take listed off</button></div>`;
    html += order.map(k => {
      const p = S.nodes.get(k), list = dv.groups.get(k), inUse = list.filter(dv.used).length;
      return `<section class="ds-group"><div class="ds-head">${mixBox("dsgroup", k, list.map(n => n.id), p ? p.label : "?")}<i style="background:${esc(lakeColor(p))}"></i><button class="ref" data-node="${esc(k)}"><span>${esc(p ? p.label : "Unknown")}</span></button><small>${inUse} of ${list.length} in use</small></div>
        <ul class="ds-list">${list.map(row).join("")}</ul></section>`;
    }).join("") || `<p class="muted">${dv.all.length ? "Nothing matches this filter." : "No tables known yet. Read some notebooks or lakehouses."}</p>`;
    box.innerHTML = html;
    for (const el of box.querySelectorAll('[data-mixed="true"]')) el.indeterminate = true;
  }
  // the columns of a table that the semantic models read so far use: Map(lower-case column -> {models, hidden})
  function modelUse(tableId) {
    const use = new Map();
    for (const sc of S.scans.values()) {
      const model = S.nodes.get("item:" + sc.itemId);
      if (sc.status !== "ok" || !model || model.type !== "SemanticModel" || !sc.details || !Array.isArray(sc.details.tables)) continue;
      for (const t of sc.details.tables) {
        if (t.source !== tableId) continue;
        for (const c of t.columns || []) {
          if (!c.source) continue;
          const k = c.source.toLowerCase(), u = use.get(k) || {models: new Set(), hidden: true};
          u.models.add(model.label); u.hidden = u.hidden && c.hidden; use.set(k, u);
        }
      }
    }
    return use;
  }
  const modelSourceTables = mid => { const m = S.nodes.get(mid), sc = m && S.scans.get(m.itemId); return ((sc && sc.details && sc.details.tables) || []).map(t => t.source).filter(id => (S.nodes.get(id) || {}).kind === "table"); };
  // the column rows a table shows on the map (All, or In use = used by a model); [] while loading
  const COLS_MAX = 40;
  function mapCols(n) {
    const mode = S.colsOnMap.get(n.id), res = S.colCache.get(colKey(n));
    if (!mode || !res) return [];
    const use = modelUse(n.id);
    const cols = (res.columns || []).map(c => { const u = use.get(String(c.name).toLowerCase()); return {name: String(c.name), type: c.type || "", used: !!u, hidden: !!(u && u.hidden)}; });
    return mode === "used" ? cols.filter(c => c.used && !c.hidden) : cols;   // In use: what a model shows, hidden ones left out
  }
  function setColsOnMap(ids, mode) {
    const load = [];
    for (const id of ids) {
      const n = S.nodes.get(id);
      if (!n || n.kind !== "table") continue;
      if (mode === "off") S.colsOnMap.delete(id);
      else { S.colsOnMap.set(id, mode); if (!S.colCache.has(colKey(n))) load.push(n); }
    }
    rebuildView(false); renderDetails(); requestDraw();
    if (load.length) loadColumnsMany(load);
  }
  // read the columns of many tables, four at a time
  async function loadColumnsMany(list) {
    const queue = [...list];
    const worker = async () => { while (queue.length) await loadColumns(queue.shift()); };
    await Promise.all(Array.from({length: Math.min(4, queue.length)}, worker));
  }
  // one map rebuild for a burst of changes (e.g. many tables' columns arriving)
  let rebuildTimer = 0;
  function rebuildSoon() { if (!rebuildTimer) rebuildTimer = setTimeout(() => { rebuildTimer = 0; rebuildView(false); }, 60); }
  const colKey = n => { const p = n && S.nodes.get(n.parent); return p && p.kind === "item" ? [p.workspaceId, p.itemId, n.schema || "", n.table || n.label].join("|").toLowerCase() : ""; };
  async function loadColumns(n, refresh = false) {
    const key = colKey(n), p = S.nodes.get(n.parent);
    if (!key || S.colLoading.has(key)) return;
    S.colLoading.add(key);
    if (S.colStale.delete(key)) refresh = true;              // its lakehouse was refreshed since
    if (refresh) S.colCache.delete(key);
    renderColumns();
    try {
      const res = await api("/api/columns", {workspaceId: p.workspaceId, lakehouseId: p.itemId, schema: n.schema || "", table: n.table || n.label, refresh});
      S.colCache.set(key, res);
      const cur = currentProject();
      if (!cur || !res.readAt || res.readAt >= cur.savedAt) dataRev++;     // read now, not out of the project's cache
    }
    catch (err) { S.colCache.set(key, {columns: [], error: err.message, hint: err.hint || ""}); }
    finally {
      S.colLoading.delete(key); renderColumns(); refreshLog(); renderDetails();
      if (S.colsOnMap.has(n.id)) rebuildSoon();
    }
  }
  function tablesNear() {
    const n = S.sel && S.nodes.get(S.sel);
    if (!n) return {title: "", list: []};
    let ids = [];
    if (n.kind === "item" && holdsData(n.type)) { const sc = S.scans.get(n.itemId); ids = (sc && sc.details && sc.details.tables) || childrenOf(n.id); }
    else if (n.kind === "schema") ids = [...S.nodes.values()].filter(m => m.schemaNode === n.id).map(m => m.id);
    else if (n.kind === "item") { const r = relations([n.id]); ids = [...(r["in:read"] || new Map()).keys(), ...(r["out:write"] || new Map()).keys(), ...(r["out:maintain"] || new Map()).keys()]; }
    else return {title: "", list: []};
    const list = [...new Set(ids)].map(id => S.nodes.get(id)).filter(m => m && m.kind === "table").sort(byLabel);
    return {title: n.kind === "item" && !holdsData(n.type) ? `Tables ${n.label} uses` : `Tables in ${n.label}`, list};
  }
  function renderColumns() {
    if (S.leftTab !== "columns") return;
    const box = $("#colsBody");
    if (!S.ws) { box.innerHTML = ""; return; }
    const near = tablesNear();
    const pick = near.list.length ? `<div class="d-sec">${esc(near.title)} <small>${near.list.length}</small></div><div class="cols-pick">${near.list.map(t => `<button data-cols="${esc(t.id)}" class="${S.colTarget === t.id ? "on" : ""}" title="${esc(t.fullName || t.label)}">${esc(t.table || t.label)}</button>`).join("")}</div>` : "";
    const n = S.colTarget && S.nodes.get(S.colTarget), use = n ? modelUse(n.id) : new Map();
    if (!n) { box.innerHTML = `<div class="empty-hint"><h2>Table content</h2><p>Select a table (on the map, under a lakehouse's Contents, or in the details panel) to see its column names here.</p></div>${pick}`; return; }
    const p = S.nodes.get(n.parent), key = colKey(n), res = key && S.colCache.get(key);
    let html = `<div class="d-type"><i style="background:${esc(colorOf(n))}"></i>Table</div><h2 class="cols-title">${esc(n.table || n.label)}</h2><div class="cols-meta">${esc(p ? p.label : "?")}${n.schema ? `, schema ${esc(n.schema)}` : ""}</div>`;
    if (!key) html += `<p class="d-note">This table's lakehouse isn't known, so its columns can't be read.</p>`;
    else if (!res || S.colLoading.has(key)) { html += `<p class="muted">Reading the column names…</p>`; if (!res && !S.colLoading.has(key)) setTimeout(() => loadColumns(n), 0); }
    else if (res.error) html += `<div class="d-error"><b>Couldn't read the columns.</b> ${esc(res.hint)}<div class="muted" style="margin-top:4px">${esc(res.error)}</div></div><div class="d-actions"><button class="btn small" data-cact="refresh">Try again</button></div>`;
    else html += `<div class="d-actions"><button class="btn small" data-cact="copy" title="One name per line, ready to paste into Excel">Copy names</button><button class="btn small" data-cact="refresh" title="Read the columns again from Fabric">Read again</button></div>
        <input class="field" id="colFilter" type="search" placeholder="Filter ${res.columns.length} columns" autocomplete="off" style="width:100%">
        <ol class="cols" id="colList">${res.columns.map(c => { const u = use.get(String(c.name).toLowerCase()); return `<li${u ? ' class="in-model"' : ""} title="${esc(c.type)}${c.nullable === false ? ", not null" : ""}${u ? `, used by ${esc([...u.models].join(", "))}${u.hidden ? " (hidden)" : ""}` : ""}">${esc(c.name)}${u ? '<span class="cm">model</span>' : ""}</li>`; }).join("")}</ol>
        <div class="cols-foot">${res.columns.length} columns, read at ${esc(fmtTime(res.readAt))} with the ${esc(res.via)}.</div>`;
    box.innerHTML = html + pick;
  }
  async function copyColumns() {
    const n = S.colTarget && S.nodes.get(S.colTarget), res = n && S.colCache.get(colKey(n));
    if (!res || !res.columns) return;
    const text = res.columns.map(c => c.name).join("\n");
    try { await navigator.clipboard.writeText(text); }
    catch { const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); }
    toast(`Copied ${res.columns.length} column names.`);
  }
  function setOpt(k, v) {
    S.opts[k] = v; store.set("opts", S.opts);
    const box = document.querySelector(`[data-opt="${k}"]`); if (box) box.checked = v;
    rebuildView(); renderAll();
  }
  function setGroupMode(mode) {
    if (mode === S.groupMode) return;
    for (const n of V.nodes) if (n.kind === "item" && !n.external) S.shown.add(n.id);
    S.groupMode = mode; store.set("groupMode", mode);
    rebuildGroups();
    S.expanded.clear(); S.treeOpen.clear();
    for (const n of S.nodes.values()) if (n.kind === "group" && defaultOpen(n)) S.treeOpen.add(n.id);
    placeInitial(); rebuildView(); renderAll();
  }

  // ============================================================ panels
  let treeTimer = 0;
  function renderTreeSoon() { if (!treeTimer) treeTimer = requestAnimationFrame(() => { treeTimer = 0; renderTree(); }); }
  const stClass = n => ({none: "", busy: "busy", ok: "ok", err: "err", na: "na"}[state(n)] || "");
  const TABLE_SVG = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1" aria-hidden="true"><rect x="1.5" y="2" width="9" height="8" rx="1"/><path d="M1.5 5h9M1.5 7.5h9M5 5v5"/></svg>';
  const FOLDER_SVG = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1" aria-hidden="true"><path d="M1.5 3h3l1 1.2h5v5.3h-9z"/></svg>';
  const byLabel = (a, b) => numOrder(String(a.table || a.label), String(b.table || b.label));
  // The list is only made again when what it shows changes; the selection's highlight is put on afterwards,
  // so picking another item doesn't rebuild it (that takes long in a big workspace)
  let treeHtml = null;
  function renderTree() {
    const body = $("#treeBody");
    if (!S.ws) { body.innerHTML = ""; treeHtml = null; return; }
    const q = S.treeFilter;
    const groups = [...S.nodes.values()].filter(n => n.kind === "group").sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
    const html = groups.map(g => {
      const all = g.members.map(id => S.nodes.get(id)).filter(Boolean);
      const members = all.filter(m => !q || m.label.toLowerCase().includes(q)).sort(byLabel);
      if (q && !members.length) return "";
      const open = !!q || S.treeOpen.has(g.id);
      const on = all.filter(m => V.vis.has(m.id)).length;
      const readable = all.filter(m => m.scannable), read = readable.filter(m => S.scans.has(m.itemId)).length;
      return `<section class="tg"><div class="tg-head">
        <input type="checkbox" class="vis" data-gvis="${esc(g.id)}" ${all.length && on === all.length ? "checked" : ""} data-mixed="${on > 0 && on < all.length}" title="Put all of them on the map, or take them all off" aria-label="${esc(g.label)} on the map">
        <button class="tg-toggle" data-tgroup="${esc(g.id)}" aria-expanded="${open}">${CHEV}<span>${esc(g.label)}</span><span class="count">${readable.length && read ? `${read}/` : ""}${all.length}</span></button>${open && all.some(m => holdsData(m.type)) ? '<span class="opt-heads" aria-hidden="true"><span class="f">Folders</span><span class="c">Contents</span></span><span class="ext-gap"></span>' : ""}</div>
        ${open ? `<ul>${members.map(itemRow).join("")}</ul>` : ""}
      </section>`;
    }).join("") || '<p class="muted" style="padding:8px">Nothing matches the filter.</p>';
    if (html !== treeHtml) { body.innerHTML = html; treeHtml = html; }
    else for (const box of body.querySelectorAll("input[type=checkbox]")) box.checked = box.defaultChecked;   // a click the app didn't take
    for (const box of body.querySelectorAll("input[data-mixed]")) box.indeterminate = box.dataset.mixed === "true";
    for (const el of body.querySelectorAll("button.row[data-node]")) el.classList.toggle("sel", isSel(el.dataset.node));
    $("#treeWs").textContent = S.ws.name;
    const link = $("#treeWsLink"); link.href = S.ws.url; link.hidden = false;
    const items = [...S.nodes.values()].filter(n => n.kind === "item" && !n.external);
    const onMap = items.filter(n => V.vis.has(n.id)).length;
    $("#treeSub").textContent = `${items.length} items, ${onMap} on the map` + (S.loadedAt ? `, list read ${fmtTime(S.loadedAt)}` : "");
    renderDatasets();
  }
  const SHORT_TYPE = {SQLEndpoint: "SQL endpoint", DataPipeline: "Pipeline", SemanticModel: "Semantic model", SparkJobDefinition: "Spark job",
    MLExperiment: "ML experiment", MLModel: "ML model", KQLDatabase: "KQL database", KQLQueryset: "KQL queryset", MirroredDatabase: "Mirrored DB"};
  const shortType = t => SHORT_TYPE[t] || typeName(t);
  const AWAY_NOTE = "Not on the map: it is only linked to datasets in folders taken off the map (or to items that are). Tick it, or use Show on map, to put it back with its datasets.";
  function itemRow(m) {
    const on = V.vis.has(m.id), lake = holdsData(m.type), contents = lake && S.contents.has(m.id), open = lake && S.treeDD.has(m.id);
    return `<li><div class="it">
      ${lake ? `<button class="tdd" data-tdd="${esc(m.id)}" aria-expanded="${open}" title="${open ? "Hide" : "Show"} its tables and folders here (the map doesn't change)" aria-label="${open ? "Hide" : "Show"} the tables and folders of ${esc(m.label)}">${CHEV}</button>` : '<span class="tdd-gap"></span>'}
      <input type="checkbox" class="vis" data-vis="${esc(m.id)}" ${on ? "checked" : ""} title="On the map" aria-label="${esc(m.label)} on the map">
      <button class="row" data-node="${esc(m.id)}"><span class="st ${stClass(m)}"></span><span class="nm">${esc(m.label)}</span>${S.pinned === m.id ? PIN_SVG : ""}${AWAY.has(m.id) ? `<span class="hint" title="${esc(AWAY_NOTE)}">hidden folders</span>` : ""}${S.groupMode === "folder" && !lake ? `<span class="hint">${esc(shortType(m.type))}</span>` : ""}</button>
      ${lake ? `<span class="opt f"><input type="checkbox" data-folders="${esc(m.id)}" ${S.folderMode.has(m.id) ? "checked" : ""} title="Folders: show its schemas and folders as nodes on the map; each one then gets its own tickbox in the list" aria-label="Folders of ${esc(m.label)} on the map"></span><span class="opt c"><input type="checkbox" data-contents="${esc(m.id)}" ${contents ? "checked" : ""} title="Contents: put all its schemas, tables and folders on the map" aria-label="All contents of ${esc(m.label)} on the map"></span>` : ""}
      ${m.url ? `<a class="ext" href="${esc(m.url)}" target="_blank" rel="noopener" title="Open in Fabric" aria-label="Open ${esc(m.label)} in Fabric">${EXT_SVG}</a>` : ""}</div>
      ${open ? `<ul class="sub">${contentsHtml(m)}</ul>` : ""}</li>`;
  }
  function lakeLists(lh) {
    const sc = S.scans.get(lh.itemId), d = (sc && sc.status === "ok" && sc.details) || {};
    const tables = (d.tables || []).map(id => S.nodes.get(id)).filter(Boolean);
    const folders = (d.folders || []).map(id => S.nodes.get(id)).filter(Boolean);
    for (const m of S.nodes.values()) if (m.parent === lh.id && isTable(m)) { const l = m.kind === "file" ? folders : tables; if (!l.includes(m)) l.push(m); }
    return {tables: tables.sort(byLabel), folders: folders.sort(byLabel)};
  }
  // A lakehouse's contents: schemas (or Tables) with their tables, then the folders under Files
  function contentsHtml(lh) {
    const sc = S.scans.get(lh.itemId);
    if (S.busy.has(lh.itemId) || !sc) return '<li class="sub-note">Reading its tables and folders…</li>';
    if (sc.status !== "ok") return `<li class="sub-note bad">${esc(sc.hint || sc.error || "It couldn't be read.")}</li>`;
    const d = sc.details || {};
    const {tables, folders} = lakeLists(lh);
    const many = tables.length > 40;
    const section = (key, title, rows, count) => {
      const sk = `${lh.id}|${key}`, open = S.subState.has(sk) ? S.subState.get(sk) : !many, fid = folderId(lh.id, key);
      const fbox = S.folderMode.has(lh.id) ? `<input type="checkbox" class="vis fold" data-foldvis="${esc(fid)}" ${V.vis.has(fid) ? "checked" : ""} title="The folder ${esc(title)} on the map (its name only)" aria-label="Folder ${esc(title)} on the map">` : "";
      return `<li><div class="it">${fbox}${mixBox("secvis", sk, sectionIds(sk), title)}<button class="sub-head" data-sub="${esc(sk)}" data-open="${open}" aria-expanded="${open}">${CHEV}${esc(title)} <small>${count}</small></button></div>${open ? `<ul>${rows}</ul>` : ""}</li>`;
    };
    const tableRow = t => `<li><div class="it sub-it">${visBox(t.id, t.label)}<button class="row" data-node="${esc(t.id)}">${TABLE_SVG}<span class="nm">${esc(t.table || t.label)}</span>${t.shortcut ? '<span class="hint">shortcut</span>' : ""}</button><button class="cols-btn" data-cols="${esc(t.id)}" title="Show its column names">Columns</button></div></li>`;
    const folderRow = f => `<li><div class="it sub-it">${visBox(f.id, f.label)}<button class="row" data-node="${esc(f.id)}">${FOLDER_SVG}<span class="nm">${esc(f.label.replace(/^Files\//, ""))}</span></button></div></li>`;
    const bySchema = new Map();
    for (const t of tables) { const k = t.schema || "Tables"; if (!bySchema.has(k)) bySchema.set(k, []); bySchema.get(k).push(t); }
    void d;
    let html = S.folderMode.has(lh.id) ? '<li class="sub-note">First box: the folder\'s name on the map. Second box: all its datasets.</li>' : "";
    html += [...bySchema.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, list]) => section("t:" + k, k, list.map(tableRow).join(""), list.length)).join("");
    if (!tables.length) html += '<li class="sub-note">No tables.</li>';
    if (lh.type !== "Warehouse" || folders.length) html += section("files", "Files", folders.length ? folders.map(folderRow).join("") : '<li class="sub-note">No folders.</li>', folders.length);
    return html;
  }
  function fmtTime(iso) { try { return new Date(iso).toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"}); } catch { return ""; } }

  function renderFocus() {
    const bar = $("#focusBar"), hint = $("#mapHint"), btn = $("#focusBtn");
    if (btn) { btn.setAttribute("aria-pressed", String(!!S.focusMode)); btn.textContent = S.focusMode ? "Leave focus" : "Focus"; }
    if (hint) hint.hidden = !!S.focusMode || !!S.pinned;
    const pb = $("#pinBar");
    if (pb) {
      pb.hidden = !S.pinned;
      const pn = S.pinned && S.nodes.get(S.pinned);
      if (pn) $("#pinText").innerHTML = `Highlight pinned on <b>${esc(pn.fullName || pn.label)}</b>${V.vis.has(pn.id) ? "" : " (not on the map)"}. Clicking other items keeps it.`;
    }
    if (!bar) return;
    bar.hidden = !S.focusMode;
    if (S.focusMode) {
      const a = S.focusAnchor, an = a && a.length === 1 && S.nodes.get(a[0]), count = V.nodes.filter(n => n.kind !== "group").length;
      const what = !a ? "what was highlighted" : an ? `${an.fullName || an.label}${isTable(an) ? ` (${{in: "where it comes from", out: "where it goes", both: "both ways"}[S.threadDir]})` : ""}` : `${a.length} items`;
      $("#focusText").textContent = `Focus mode on ${what}, ${S.hl === "direct" ? "direct links" : "full lineage"}: ${count} items. Anything you tick is added.`;
    }
  }
  function renderTitle() {
    renderFocus();
    const tb = $("#titleblock");
    if (!S.ws) { tb.hidden = true; return; }
    tb.hidden = false;
    $("#tbName").textContent = S.ws.name; $("#tbLink").href = S.ws.url;
    const items = [...S.nodes.values()].filter(n => n.kind === "item" && !n.external);
    const read = items.filter(n => S.scans.has(n.itemId) && S.scans.get(n.itemId).status === "ok").length;
    let links = 0; for (const e of S.edges.values()) if (DATA_KINDS.has(e.kind) && e.kind !== "references") links++;
    $("#tbItems").textContent = items.length; $("#tbRead").textContent = read; $("#tbLinks").textContent = links;
    const foot = $("#tbFoot");
    if (S.batch.total > 1) {
      const pct = Math.round(S.batch.done / S.batch.total * 100);
      foot.innerHTML = `<span>Reading ${S.batch.done + S.running} of ${S.batch.total}</span><span class="meter"><i style="width:${pct}%"></i></span><button data-act="stop">Stop</button>`;
    } else foot.innerHTML = `<span>Select an item to read it. Selecting it again uses the copy already read.</span>`;
  }
  function updateActivity() {
    const n = S.running + S.queue.length;
    setActivity(n ? `Reading ${n} item${n === 1 ? "" : "s"}` : "", n > 0);
  }
  function setActivity(text, busy) {
    $("#activity").innerHTML = text ? `${busy ? '<span class="pulse"></span>' : ""}<span>${esc(text)}</span>` : "";
  }
  function toast(msg) { setActivity(msg, false); setTimeout(() => updateActivity(), 5000); }

  // ---- details
  function relations(ids) {
    const out = {};
    const set = new Set(ids);
    for (const e of S.edges.values()) {
      let key, other;
      if (set.has(e.source) && !set.has(e.target)) { key = "out:" + e.kind; other = e.target; }
      else if (set.has(e.target) && !set.has(e.source)) { key = "in:" + e.kind; other = e.source; }
      else continue;
      const m = out[key] || (out[key] = new Map());
      const list = m.get(other) || [];
      for (const ev of e.evidence || []) list.push({...ev, via: set.has(e.source) ? e.source : e.target});
      m.set(other, list);
    }
    return out;
  }
  let rowSeq = 0;
  function refRow(id, evidence = [], extra = "", ctx = "") {
    const n = S.nodes.get(id);
    const lake = !!n && n.kind === "item" && holdsData(n.type), ddKey = `${ctx}|${id}`, ddOpen = lake && S.ddOpen.has(ddKey);
    const dd = lake ? `<button class="dd" data-dd="${esc(ddKey)}" data-lh="${esc(id)}" aria-expanded="${ddOpen}" title="${ddOpen ? "Hide" : "Show"} its tables and folders" aria-label="${ddOpen ? "Hide" : "Show"} the tables and folders of ${esc(n.label)}">${CHEV}</button>` : "";
    const label = n ? (n.kind === "table" || n.kind === "file" ? n.label : n.label) : id;
    let chip = "";
    if (n && (n.kind === "table" || n.kind === "file")) { const p = S.nodes.get(n.parent); chip = `<span class="chip"><i style="background:${esc(lakeColor(p))}"></i>${esc(p ? p.label : "?")}</span>`; }
    else if (n && n.kind === "item") chip = `<span class="chip">${esc(typeName(n.type))}${n.external ? " elsewhere" : ""}</span>`;
    else if (n) chip = `<span class="chip">${esc(n.kind === "missing" ? "not found" : "outside Fabric")}</span>`;
    const evs = evidence.filter(e => e && (e.where || e.code));
    const rid = "ev" + (++rowSeq);
    const first = evs[0] ? evs[0].where + (evs.length > 1 ? ` +${evs.length - 1}` : "") : "";
    return `<li><div class="ref-line">${n && n.kind !== "group" ? visBox(id, label) : ""}${chip}<button class="ref" data-node="${esc(id)}"><span>${esc(label)}</span></button>${dd}${extra}${first ? `<button class="ev-toggle" data-ev="${rid}" aria-expanded="false">${esc(first)}</button>` : ""}</div>${evs.length ? `<div class="ev" id="${rid}" hidden>${evs.map(e => `<div>${esc(e.where || "")}${e.verb ? `, ${esc(e.verb)}` : ""}${e.note ? `, ${esc(e.note)}` : ""}</div>${e.code ? `<code>${esc(e.code)}</code>` : ""}`).join("")}</div>` : ""}${ddOpen ? lakeDropdown(n, ddKey) : ""}</li>`;
  }
  // A lakehouse's contents for its dropdown: schemas (or Tables) with their tables, then Files.
  // Tables the code uses but the lakehouse doesn't list are included; for a lakehouse that hasn't
  // been read (or is in another workspace) only those are known.
  function lakeSections(lh) {
    const sc = S.scans.get(lh.itemId), d = sc && sc.status === "ok" ? (sc.details || {}) : null;
    const known = [...S.nodes.values()].filter(m => m.parent === lh.id && isTable(m));
    const tables = d ? (d.tables || []).map(id => S.nodes.get(id)).filter(Boolean) : [];
    const folders = d ? (d.folders || []).map(id => S.nodes.get(id)).filter(Boolean) : [];
    for (const m of known) { const list = m.kind === "file" ? folders : tables; if (!list.includes(m)) list.push(m); }
    const secs = new Map();
    for (const t of tables.sort(byLabel)) { const k = t.schema || "Tables"; if (!secs.has(k)) secs.set(k, []); secs.get(k).push(t); }
    const out = [...secs.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, rows]) => ({key: "t:" + k, title: k, rows}));
    if (folders.length) out.push({key: "files", title: "Files", rows: folders.sort(byLabel)});
    const state = sc ? (sc.status === "ok" ? "ok" : "error") : S.busy.has(lh.itemId) || (!lh.external && lh.scannable) ? "reading" : "unread";
    return {state, sections: out, error: sc && sc.status !== "ok" ? (sc.hint || sc.error || "") : ""};
  }
  function lakeDropdown(lh, key) {
    const info = lakeSections(lh);
    let html = "";
    if (info.state === "reading") html += '<p class="dd-note">Reading its tables and folders…</p>';
    else if (info.state === "unread") html += '<p class="dd-note">In another workspace: only the tables that what you have read uses are known.</p>';
    else if (info.state === "error") html += `<p class="dd-note bad">${esc(info.error || "It couldn't be read.")}</p>`;
    for (const sec of info.sections) {
      const sk = `${key}|${sec.key}`, open = S.ddSec.has(sk) ? S.ddSec.get(sk) : sec.rows.length <= 12;
      S.ddSecIds.set(sk, sec.rows.map(r => r.id));
      html += `<div class="dd-sec"><div class="dd-head">${mixBox("ddsecvis", sk, sec.rows.map(r => r.id), sec.title)}<button class="dd-toggle" data-ddsec="${esc(sk)}" data-open="${open}" aria-expanded="${open}">${CHEV}${esc(sec.title)} <small>${sec.rows.length}</small></button></div>
        ${open ? `<ul class="dd-list">${sec.rows.map(r => `<li><div class="ref-line">${visBox(r.id, r.label)}<button class="ref" data-node="${esc(r.id)}" title="${esc(r.fullName || r.label)}">${r.kind === "file" ? FOLDER_SVG : TABLE_SVG}<span>${esc(r.kind === "file" ? r.label.replace(/^Files\//, "") : (r.table || r.label))}</span></button>${r.kind === "table" ? `<button class="ev-toggle" data-act="columns" data-id="${esc(r.id)}" title="Show its column names">Columns</button>` : ""}</div></li>`).join("")}</ul>` : ""}</div>`;
    }
    if (info.state === "ok" && !info.sections.length) html += '<p class="dd-note">No tables or folders.</p>';
    return `<div class="lh-dd">${html}</div>`;
  }
  function refList(title, map, note = "") {
    if (!map || !map.size) return "";
    const rows = [...map.entries()].sort((a, b) => numOrder(sortKey(a[0]), sortKey(b[0])));
    return `<div class="d-sec">${esc(title)} <small>${rows.length}</small></div>${note}<ul class="refs">${rows.map(([id, ev]) => refRow(id, ev, "", title)).join("")}</ul>`;
  }
  const sortKey = id => { const n = S.nodes.get(id); if (!n) return id; const p = n.parent && S.nodes.get(n.parent); return (p ? p.label + "/" : "") + n.label; };
  function actions(n) {
    const bits = [];
    if (linkOf(n)) bits.push(`<a class="btn" href="${esc(linkOf(n))}" target="_blank" rel="noopener" title="${n.kind === "table" && !tableLink(n) ? "Opens its lakehouse or warehouse; see below to open the table itself" : "Open it in Fabric"}">${EXT_SVG}Open in Fabric</a>`);
    if (n.kind === "item" && !n.external && n.scannable) {
      const busy = S.busy.has(n.itemId);
      bits.push(S.scans.has(n.itemId)
        ? `<button class="btn" data-act="refresh" data-item="${esc(n.itemId)}" ${busy ? "disabled" : ""} title="Read it again from Fabric; what was read before is dropped, so your latest changes show">Refresh</button>`
        : `<button class="btn" data-act="rescan" data-item="${esc(n.itemId)}" ${busy ? "disabled" : ""} title="Read it from Fabric">Read now</button>`);
      if (S.scans.has(n.itemId)) bits.push(`<button class="btn" data-act="unload" data-item="${esc(n.itemId)}" ${busy ? "disabled" : ""} title="Forget what was read: it goes back to not read and its links leave the map. Selecting it reads it again.">Unload</button>`);
    }
    if (n.kind === "item" && (n.type === "Notebook" || n.type === "DataPipeline") && !n.external && n.scannable) bits.push(`<button class="btn" data-act="cll" data-item="${esc(n.itemId)}" title="See what it does to each column (Notebook-Level Lineage)">Column lineage</button>`);
    if (n.kind === "item" && (n.type === "SemanticModel" || n.type === "Report") && !n.external) bits.push(`<button class="btn" data-act="cllds" data-id="item:${esc(n.itemId)}" title="See the columns reaching it and the changes on their way (Column-Level Lineage)">Column changes</button>`);
    if (n.kind === "table") bits.push(`<button class="btn" data-act="cllds" data-id="${esc(n.id)}" title="See the columns that change along this table's thread">Column changes</button>`);
    if (n.kind === "table") bits.push(`<button class="btn" data-act="columns" data-id="${esc(n.id)}" title="Show its column names in the Table content tab">Show columns</button>`);
    if (n.kind === "item" && holdsData(n.type) && !n.external) bits.push(`<button class="btn" data-act="contents" data-id="${esc(n.id)}" title="Its schemas, folders and tables, on the map and in the left panel">${S.contents.has(n.id) ? "Hide its contents" : "Show its contents"}</button>`);
    bits.push(S.pinned === n.id
      ? `<button class="btn" data-act="unpin" title="Let the highlight follow what you select again">Unpin highlight</button>`
      : `<button class="btn" data-act="pin" data-id="${esc(n.id)}" title="Keep its lineage highlighted while you click other items">Pin its highlight</button>`);
    if (!S.focusMode && n.kind !== "group" && n.kind !== "schema" && (isTable(n) || n.kind === "item") && fullGraph().adj.has(n.id))
      bits.push(`<button class="btn" data-act="reveal" data-id="${esc(n.id)}" title="Put everything related to it on the map (also what you took off) and highlight it">Show all its relations</button>`);
    if (S.sel === n.id && S.active && S.active.size > 1) bits.push(`<button class="btn" data-act="zoomchain" title="Fit the map to everything highlighted">Zoom to its lineage</button>`);
    if (S.sel === n.id && S.active && S.active.size > 1 && !isTable(n)) bits.push(`<button class="btn" data-act="focusnow" title="Show only what is highlighted; your tickboxes don't change">${S.focusMode ? "Leave focus" : "Focus on its lineage"}</button>`);
    if (n.kind !== "group") bits.push(`<button class="btn" data-act="${V.vis.has(n.id) ? "hide" : "show"}" data-id="${esc(n.id)}">${V.vis.has(n.id) ? "Hide from map" : "Show on map"}</button>`);
    return `<div class="d-actions">${bits.join("")}</div>`;
  }
  function head(n, typeText) {
    const col = colorOf(n);
    return `<div class="d-type"><i style="background:${esc(col)}"></i>${esc(typeText)}${S.pinned === n.id ? `<span class="pin-chip">${PIN_SVG}Pinned highlight</span>` : ""}</div><h2 class="d-title">${esc(n.fullName || n.label)}</h2>${actions(n)}`;
  }
  function statusLine(n) {
    if (n.kind !== "item" || n.external) return "";
    const b = S.busy.get(n.itemId), sc = S.scans.get(n.itemId);
    if (b) return `<div class="d-status">${b === "queued" ? "Waiting to be read…" : "Reading it from Fabric…"}</div>`;
    if (!sc) return n.scannable ? `<div class="d-status">Not read yet.</div>` : `<div class="d-status">Fabric doesn't provide the content of this kind of item.</div>`;
    let html = `<div class="d-status">Read at ${esc(fmtTime(sc.scannedAt))}${sc.ms ? ` in ${(sc.ms / 1000).toFixed(1)} s` : ""}. Selecting it again uses this copy.</div>`;
    if (sc.status === "error") html += `<div class="d-error"><b>Couldn't read it.</b> ${esc(sc.hint || "")}<div class="muted" style="margin-top:4px">${esc(sc.error || "")}</div></div>`;
    else if (sc.summary) html += `<p class="d-summary">${esc(sc.summary)}</p>`;
    return html;
  }
  function renderDetailsInner() {
    const box = $("#detailsBody");
    rowSeq = 0;
    if (!S.ws) { box.innerHTML = ""; return; }
    if (S.selEdge) { box.innerHTML = edgeDetails(); return; }
    if (S.multi.size > 1) { box.innerHTML = multiDetails(); return; }
    const n = S.sel && S.nodes.get(S.sel);
    if (!n) { box.innerHTML = overview(); return; }
    if (n.kind === "group") box.innerHTML = groupDetails(n);
    else if (n.kind === "schema") box.innerHTML = schemaDetails(n);
    else if (n.kind === "table" || n.kind === "file") box.innerHTML = tableDetails(n);
    else if (n.kind === "missing" || n.kind === "external") box.innerHTML = head(n, n.kind === "missing" ? "Not found" : "Outside Fabric") + `<p class="d-note">${esc(n.note || "")}</p>${n.detail ? `<div class="ev"><code>${esc(n.detail)}</code></div>` : ""}` + relationsHtml([n.id, ...childrenOf(n.id)]);
    else if (holdsData(n.type)) box.innerHTML = lakehouseDetails(n);
    else box.innerHTML = itemDetails(n);
  }
  const childrenOf = id => [...S.nodes.values()].filter(m => m.parent === id).map(m => m.id);
  function relationsHtml(ids, order) {
    const rel = relations(ids);
    const keys = order || ["in:read", "out:write", "out:maintain", "out:run", "in:run", "out:refresh", "in:refresh", "in:model_source", "out:model_source", "in:report_model", "out:report_model", "in:shortcut", "out:shortcut", "out:default_lakehouse", "in:default_lakehouse", "out:attached", "in:attached", "out:environment", "in:environment", "out:references", "in:references"];
    return keys.map(k => { const [dir, kind] = k.split(":"); const st = EDGE[kind]; return st ? refList(st[dir], rel[k]) : ""; }).join("");
  }
  // With nothing selected: what the workspace holds, type by type, and reading it (all at once or a type at a time)
  function readList(items) {
    const types = [...new Set(items.map(n => n.type))].sort((a, b) => typeOrder(a) - typeOrder(b) || typeName(a, true).localeCompare(typeName(b, true)));
    const group = t => S.groupMode === "type" ? [...S.nodes.values()].find(g => g.kind === "group" && g.key === t) : null;
    return types.map(t => {
      const all = items.filter(n => n.type === t), can = all.filter(n => n.scannable);
      const read = can.filter(n => S.scans.has(n.itemId)).length, reading = can.filter(n => S.busy.has(n.itemId)).length;
      const left = can.length - read - reading, g = group(t), name = typeName(t, all.length !== 1);
      const failed = can.filter(n => (S.scans.get(n.itemId) || {}).status === "error").length;
      const label = g ? `<button class="ref" data-node="${esc(g.id)}" title="Show the list of ${esc(typeName(t, true).toLowerCase())}"><span>${esc(name)}</span></button>` : `<span>${esc(name)}</span>`;
      const state = !can.length ? '<span class="muted" title="Fabric doesn\'t let these be read">can\'t be read</span>'
        : reading ? `<span class="muted">reading ${reading}…</span>`
        : left ? `<button class="btn small" data-act="readall" data-type="${esc(t)}">Read ${left}</button>` : '<span class="ok-mark">all read</span>';
      return `<tr><td>${label}</td><td class="num">${can.length ? `${read} of ${can.length} read` : all.length}${failed ? `, <span class="bad-mark" title="Select them to see why">${failed} failed</span>` : ""}</td><td>${state}</td></tr>`;
    }).join("");
  }
  function overview() {
    const items = [...S.nodes.values()].filter(n => n.kind === "item" && !n.external);
    const readable = items.filter(n => n.scannable), done = readable.filter(n => S.scans.has(n.itemId)).length;
    const busy = readable.filter(n => S.busy.has(n.itemId)).length, unread = readable.length - done - busy;
    const failed = readable.filter(n => (S.scans.get(n.itemId) || {}).status === "error").length;
    return `<div class="empty-hint"><h2>${esc(S.ws.name)}</h2>
      <p>The map shows what's in the workspace. Nothing inside an item is read until you select it.</p>
      <ol><li>Select a notebook: its code is read and the map draws the tables it reads (blue) and writes (orange).</li>
      <li>Select a lakehouse: its tables and shortcuts are listed.</li>
      <li>Select a table: see every notebook that writes or reads it.</li></ol>
      <p>Ctrl+click an item, or the arrow at its corner, to open it in Fabric.</p>
      <div class="d-sec">Read <small>${done} of ${readable.length} items read${failed ? `, ${failed} failed` : ""}</small></div>
      <div class="d-actions">
        ${unread ? `<button class="btn primary" data-act="readevery" title="Read every item that hasn't been read yet">Read all (${unread})</button>`
          : busy ? `<span class="muted">Reading ${busy}…</span>` : '<span class="ok-mark">Everything is read</span>'}
        ${S.scans.size ? `<button class="btn" data-act="unloadall" title="Forget everything that was read: every item goes back to not read">Unload everything read (${readIds(items).length})</button>` : ""}
      </div>
      <table class="tbl read-types">${readList(items)}</table></div>`;
  }
  function itemDetails(n) {
    const sc = S.scans.get(n.itemId) || {};
    const d = sc.details || {};
    let html = head(n, typeName(n.type) + (n.external ? ` in ${n.workspaceName || "another workspace"}` : "")) + statusLine(n);
    if (AWAY.has(n.id)) html += `<p class="d-note">${esc(AWAY_NOTE)}</p>`;
    if (n.type === "Notebook" && sc.status === "ok") {
      const facts = [["Language", d.language], ["Cells", d.cells ? `${d.cells} (${d.codeCells} with code)` : ""]];
      html += `<dl class="kv">${facts.filter(f => f[1]).map(f => `<dt>${esc(f[0])}</dt><dd>${esc(f[1])}</dd>`).join("")}</dl>`;
      if ((d.includedFrom || []).length) html += `<p class="d-note">Uses names defined in ${esc(d.includedFrom.join(", "))} (pulled in with %run).</p>`;
      if ((d.regexCells || []).length) html += `<p class="d-note">Cell ${esc(d.regexCells.join(", "))} isn't valid Python, so it was read with simpler pattern matching.</p>`;
    }
    if (n.type === "SemanticModel" && (d.tables || []).length) html += modelTablesHtml(n, d);
    if (n.type === "DataPipeline" && (d.activities || []).length) {
      html += `<div class="d-sec">Activities that touch other items <small>${d.activities.length}</small></div><table class="tbl">${d.activities.map(a => `<tr><td>${esc(a.name)}</td><td class="num">${esc(a.type)}</td></tr>`).join("")}</table>`;
    }
    html += relationsHtml([n.id]);
    const un = sc.unresolved || [];
    if (un.length) html += `<div class="d-sec">Names built at run time <small>${un.length}</small></div><p class="d-note">The code builds these names while it runs, so they can't be placed on the map.</p><ul class="refs">${un.map(u => { const rid = "un" + (++rowSeq); return `<li><div class="ref-line"><span class="chip">${esc(u.op || "")}</span><span>${esc(u.shown)}</span><button class="ev-toggle" data-ev="${rid}">${esc(u.where || "")}</button></div><div class="ev" id="${rid}" hidden>${u.code ? `<code>${esc(u.code)}</code>` : ""}</div></li>`; }).join("")}</ul>`;
    const ex = d.exports || {};
    const names = Object.keys(ex);
    if (n.type === "Notebook" && names.length && names.length <= 30 && relations([n.id])["in:run"]) html += `<div class="d-sec">Names it defines for %run <small>${names.length}</small></div><dl class="kv">${names.map(k => `<dt>${esc(k)}</dt><dd>${esc(ex[k].join(", "))}</dd>`).join("")}</dl>`;
    return html;
  }
  function lakehouseDetails(n) {
    const sc = S.scans.get(n.itemId) || {};
    const d = sc.details || {};
    let html = head(n, n.external ? `${typeName(n.type)} in ${n.workspaceName || "another workspace"}` : typeName(n.type)) + statusLine(n);
    const kids = childrenOf(n.id);
    const rel = relations(kids);
    const nbs = [...S.nodes.values()].filter(m => m.kind === "item" && !m.external && m.type === "Notebook");
    const readNb = nbs.filter(m => S.scans.has(m.itemId)).length;
    // seen from the lakehouse's tables: writers arrive as in:write, readers leave as out:read
    const w2 = new Map(), r2 = new Map(), m2 = new Map(), models = new Map(), sc2 = new Map();
    for (const [k, map] of Object.entries(rel)) for (const [id, ev] of map) {
      const target = k === "in:write" ? w2 : k === "out:read" ? r2 : k === "in:maintain" ? m2 : k === "out:model_source" ? models : k === "in:shortcut" ? sc2 : null;
      if (target) target.set(id, (target.get(id) || []).concat(ev));
    }
    const coverage = nbs.length ? `<p class="d-note">Based on the ${readNb} of ${nbs.length} notebooks read so far.${readNb < nbs.length ? ` <button class="btn small" data-act="readall" data-type="Notebook">Read the other ${nbs.length - readNb}</button>` : ""}</p>` : "";
    html += refList("Written by", w2, coverage) || (nbs.length ? `<div class="d-sec">Written by</div>${coverage}<p class="muted">Nothing found yet.</p>` : "");
    html += refList("Read by", r2) + refList("Maintained by", m2) + refList("Used by semantic models", models) + refList("Shortcut sources", sc2);
    html += relationsHtml([n.id], ["in:default_lakehouse", "in:attached", "in:references", "out:references"]);
    html += lakeCtl(n);
    if (sc.status === "ok") {
      const tables = (d.tables || []).map(id => S.nodes.get(id)).filter(Boolean);
      const shown = S.contents.has(n.id);
      html += `<div class="d-sec">Tables <small>${tables.length}${d.tablesVia ? `, listed with the ${esc(d.tablesVia)}` : ""}</small><button class="btn small" data-act="contents" data-id="${esc(n.id)}">${shown ? "Hide contents" : "Show contents"}</button></div>`;
      if (tables.length) {
        const ioOf = id => { const r = relations([id]); return {in: (r["in:write"] || new Map()).size, out: ((r["out:read"] || new Map()).size + (r["out:model_source"] || new Map()).size)}; };
        html += `<table class="tbl">${tables.sort((a, b) => a.label.localeCompare(b.label)).map(t => { const io = ioOf(t.id); return `<tr><td>${visBox(t.id, t.label)}<button class="ref" data-node="${esc(t.id)}"><span>${esc(t.label)}</span></button>${t.shortcut ? ' <span class="chip">shortcut</span>' : ""}</td><td class="num"><span class="io" title="written by, read by"><span class="in">${io.in ? `<b>${io.in}</b> in` : ""}</span><span class="out">${io.out ? `<b>${io.out}</b> out` : ""}</span></span></td></tr>`; }).join("")}</table>`;
      }
      if (d.sqlEndpoint && d.sqlEndpoint.connectionString) html += `<div class="d-sec">SQL analytics endpoint</div><dl class="kv"><dt>Server</dt><dd>${esc(d.sqlEndpoint.connectionString)}</dd><dt>Schemas</dt><dd>${d.schemas ? `on (default ${esc(d.defaultSchema)})` : "off"}</dd></dl>`;
      for (const note of d.notes || []) html += `<p class="d-note">${esc(note)}</p>`;
    }
    return html;
  }
  // A model's tables, each opening onto its columns: by default all the source table's columns,
  // marked in the model / hidden in the model / not in the model; or only the model's visible ones.
  function modelTablesHtml(n, d) {
    const only = S.modelColsVisibleOnly, src = modelSourceTables(n.id);
    let html = `<div class="d-sec">Model tables <small>${d.tables.length}</small></div>
      <label class="tick-line"><input type="checkbox" data-modelonly ${only ? "checked" : ""}> Only the model's visible columns</label>
      ${src.length ? colsMapCtl(src, "model:" + n.id) : ""}<ul class="mt-list">`;
    for (const t of d.tables) {
      const key = `${n.id}|${t.table}`, open = S.modelColsOpen.has(key) ? S.modelColsOpen.get(key) : d.tables.length <= 8;
      const s = t.source && S.nodes.get(t.source), cols = t.columns || [];
      html += `<li class="mt"><div class="mt-head"><button class="dd-toggle" data-mcols="${esc(key)}" aria-expanded="${open}">${CHEV}<b>${esc(t.table)}</b></button>
        <small class="muted">${esc(t.kind || t.mode)}${cols.length ? `, ${cols.length} columns` : ""}</small>
        ${s ? `<button class="ref" data-node="${esc(s.id)}"><span>${esc(sortKey(s.id))}</span></button>` : '<span class="muted">no lakehouse source</span>'}</div>
        ${open ? `<div class="mt-cols">${modelColsHtml(t, s, only)}</div>` : ""}</li>`;
    }
    return html + "</ul>";
  }
  function modelColsHtml(t, src, only) {
    const mcols = t.columns || [], bySource = new Map(mcols.filter(c => c.source).map(c => [c.source.toLowerCase(), c]));
    let rows;
    if (only) rows = mcols.filter(c => !c.hidden).map(c => ({name: c.name, type: c.dataType, cls: "c-used", note: c.calculated ? "calculated" : c.source && c.source !== c.name ? `from ${c.source}` : ""}));
    else {
      const table = src && src.kind === "table" ? src : null, res = table && S.colCache.get(colKey(table));
      if (table && !res) { loadColumns(table); return '<p class="dd-note">Reading the source table\'s columns…</p>'; }
      if (res && (res.columns || []).length) {
        const names = new Set(res.columns.map(c => String(c.name).toLowerCase()));
        rows = res.columns.map(c => {
          const m = bySource.get(String(c.name).toLowerCase());
          return {name: c.name, type: c.type || "", cls: m ? (m.hidden ? "c-hidden" : "c-used") : "c-unused",
                  note: m ? (m.hidden ? "hidden in the model" : m.name !== c.name ? `in the model as ${m.name}` : "in the model") : "not in the model"};
        });
        for (const c of mcols) if (c.calculated || (c.source && !names.has(c.source.toLowerCase())))
          rows.push({name: c.name, type: c.dataType, cls: c.hidden ? "c-hidden" : "c-used", note: c.calculated ? "calculated in the model" : `reads ${c.source}, not in the table`});
      } else rows = mcols.map(c => ({name: c.name, type: c.dataType, cls: c.hidden ? "c-hidden" : "c-used", note: c.hidden ? "hidden in the model" : c.calculated ? "calculated" : ""}));
    }
    if (!rows.length) return `<p class="dd-note">${only ? "No visible columns in the model." : "No columns found."}</p>`;
    const visible = rows.filter(r => r.cls === "c-used").length;
    return `<p class="dd-note">${rows.length} column${rows.length === 1 ? "" : "s"}${only ? "" : `, ${visible} visible in the model`}.</p>
      <table class="tbl cols">${rows.map(r => `<tr class="${r.cls}"><td>${esc(r.name)}</td><td class="num">${esc(r.type)}</td><td>${esc(r.note)}</td></tr>`).join("")}</table>`;
  }
  // a lakehouse: its folders on the map (all at once), and the columns of its tables on the map
  function lakeCtl(n) {
    const on = S.folderMode.has(n.id), tables = lakeData(n.id).filter(t => t.kind === "table" && V.vis.has(t.id)).map(t => t.id);
    return `<div class="thread-ctl"><span>Folders on the map</span><div class="seg" role="group" aria-label="Its folders on the map">
        <button data-lakefold="on" data-id="${esc(n.id)}" aria-pressed="${on}" title="Show all its schemas and folders on the map">Show all</button>
        <button data-lakefold="off" data-id="${esc(n.id)}" aria-pressed="${!on}" title="Take all its folders off the map">Hide all</button></div></div>
      <label class="tick-line" title="Only its datasets with a line to something on the map; the others are left out"><input type="checkbox" data-linkedonly="${esc(n.id)}" ${S.linkedOnly.has(n.id) ? "checked" : ""}> Linked tables only</label>
      ${tables.length ? colsMapCtl(tables, "lake:" + n.id) : '<p class="d-note">Columns can be shown once some of its tables are on the map.</p>'}`;
  }
  // Columns on the map for one table, or for all the tables of a model or lakehouse: Off / All / In use
  function colsMapCtl(ids, scope = "") {
    const modes = ids.map(id => S.colsOnMap.get(id) || "off"), mode = modes.every(m => m === modes[0]) ? modes[0] : "";
    const used = ids.some(id => [...modelUse(id).values()].some(u => !u.hidden));
    const b = (m, label, title, dis = false) => `<button data-colsmap="${m}" ${scope ? `data-scope="${esc(scope)}"` : ""} aria-pressed="${mode === m}" ${dis ? "disabled" : ""} title="${title}">${label}</button>`;
    return `<div class="thread-ctl"><span>${scope ? "Columns of its tables on the map" : "Columns on the map"}</span><div class="seg" role="group" aria-label="Columns on the map">
      ${b("off", "Off", "Don't show columns on the map")}${b("all", "All", "Show all the columns on the map")}
      ${b("used", "In use", used ? "Only the columns a semantic model shows (columns it hides are left out)" : "No semantic model read so far shows these columns", !used)}</div></div>`;
  }
  // Teaching the app Fabric's table links, or forgetting what it learned
  function tableLinkCtl(n) {
    const p = n.kind === "table" && S.nodes.get(n.parent);
    if (!p || !holdsData(p.type)) return "";
    const kind = typeName(p.type).toLowerCase();
    if (S.tableLinks[p.type]) return `<p class="d-note link-note">Open in Fabric opens this table, using the ${esc(kind)} table link you gave.
      <button class="linkish" data-act="forgetlink" data-type="${esc(p.type)}">Forget that link</button></p>`;
    return `<details class="learn-link"${S.learnOpen ? " open" : ""}><summary>Open the table itself in Fabric</summary>
      <p class="d-note">Open in Fabric opens the ${esc(kind)} now. Fabric can open a table directly, but doesn't publish what such links look like,
        so show the app one: in Fabric, open the ${esc(kind)}, select <b>…</b> next to any table, choose <b>Copy URL</b>, and paste it here.</p>
      <div class="learn-row"><input type="url" id="learnLink" placeholder="https://app.fabric.microsoft.com/…" aria-label="A table link copied from Fabric">
        <button class="btn small" data-act="learnlink">Use it</button></div>
      ${S.learnError ? `<p class="d-note bad">${esc(S.learnError)}</p>` : ""}</details>`;
  }
  function threadCtl() {
    const b = (dir, label, title) => `<button data-thread="${dir}" aria-pressed="${S.threadDir === dir}" title="${title}">${label}</button>`;
    return `<div class="thread-ctl"><span>Follow</span><div class="seg" role="group" aria-label="Which way to follow it">
      ${b("in", "Inputs", "Where it comes from: what writes it, everything those read and write, and on upstream")}
      ${b("both", "Both ways", "What writes and reads it, everything those read and write, then upstream and downstream")}
      ${b("out", "Outputs", "Where it goes: what reads it, everything those read and write, and on downstream")}</div>
      <button class="btn small" data-act="focusnow" title="Show only what is highlighted; your tickboxes don't change">${S.focusMode ? "Leave focus" : "Focus"}</button></div>`;
  }
  function tableDetails(n) {
    const p = S.nodes.get(n.parent);
    let html = head(n, n.kind === "table" ? "Table" : "Folder") + tableLinkCtl(n) + (S.sel === n.id ? threadCtl() : "") + (n.kind === "table" ? colsMapCtl([n.id]) : "");
    const pRead = p && p.itemId && S.scans.has(p.itemId);
    if (n.kind === "table") {
      const listed = n.listed ? "Yes" : pRead ? "No. The code names it, but the lakehouse doesn't list it (it may be created at run time, or be misspelled)." : "Unknown until the lakehouse is read.";
      html += `<dl class="kv"><dt>Lakehouse</dt><dd>${p ? `<button class="ref" data-node="${esc(p.id)}"><span>${esc(p.label)}</span></button>` : "?"}</dd>${n.schema ? `<dt>Schema</dt><dd>${esc(n.schema)}</dd>` : ""}<dt>In the lakehouse list</dt><dd>${esc(listed)}</dd>${n.format ? `<dt>Format</dt><dd>${esc(n.format)}</dd>` : ""}</dl>`;
      if (p && p.itemId && !pRead && !p.external) html += `<div class="d-actions"><button class="btn small" data-act="rescan" data-item="${esc(p.itemId)}">Read ${esc(p.label)}</button></div>`;
    } else if (p) html += `<dl class="kv"><dt>Lakehouse</dt><dd><button class="ref" data-node="${esc(p.id)}"><span>${esc(p.label)}</span></button></dd></dl>`;
    const nbs = [...S.nodes.values()].filter(m => m.kind === "item" && !m.external && m.type === "Notebook");
    const readNb = nbs.filter(m => S.scans.has(m.itemId)).length;
    if (readNb < nbs.length) html += `<p class="d-note">Based on the ${readNb} of ${nbs.length} notebooks read so far. <button class="btn small" data-act="readall" data-type="Notebook">Read the other ${nbs.length - readNb}</button></p>`;
    html += relationsHtml([n.id], ["in:write", "out:read", "in:maintain", "out:model_source", "in:shortcut", "out:shortcut", "in:references"]);
    return html;
  }
  function schemaDetails(n) {
    const lh = S.nodes.get(n.parent);
    let list = [];
    if (lh) { const {tables, folders} = lakeLists(lh); list = [...tables, ...folders].filter(t => secKeyOf(t) === n.sec); }
    const onMap = list.filter(t => V.vis.has(t.id)).length, files = n.sec === "files";
    return `<div class="d-type"><i style="background:${esc(lakeColor(lh))}"></i>${files ? "Files folder" : n.sec === "t:Tables" ? "Tables folder" : "Schema"}</div><h2 class="d-title">${esc((lh ? lh.label + "." : "") + n.label)}</h2>
      <div class="d-actions"><button class="btn" data-act="hide" data-id="${esc(n.id)}">Hide from map</button></div>
      <p class="d-status">${list.length} ${files ? "folders" : "tables"}, ${onMap} on the map.</p>
      <ul class="refs">${list.map(t => `<li><div class="ref-line">${visBox(t.id, t.label)}<button class="ref" data-node="${esc(t.id)}"><span>${esc(t.kind === "file" ? t.label.replace(/^Files\//, "") : (t.table || t.label))}</span></button>${t.kind === "table" ? `<button class="ev-toggle" data-act="columns" data-id="${esc(t.id)}">Columns</button>` : ""}</div></li>`).join("")}</ul>`;
  }
  function groupDetails(g) {
    const members = g.members.map(id => S.nodes.get(id)).filter(Boolean).sort((a, b) => numOrder(a.label, b.label));
    const unread = members.filter(m => m.scannable && !S.scans.has(m.itemId));
    const allOn = groupAllOn(g);
    return `<div class="d-type">${S.groupMode === "folder" ? "Folder" : "Item type"}</div><h2 class="d-title">${esc(g.label)}</h2>
      <div class="d-actions">${unread.length ? `<button class="btn primary" data-act="readgroup" data-id="${esc(g.id)}">Read all ${unread.length}</button>` : ""}
      ${readIds(members).length ? `<button class="btn" data-act="refreshgroup" data-id="${esc(g.id)}" title="Read them all again from Fabric">Refresh all ${readIds(members).length}</button>` : ""}
      ${readIds(members).length ? `<button class="btn" data-act="unloadgroup" data-id="${esc(g.id)}" title="Forget what was read for all of them">Unload all ${readIds(members).length}</button>` : ""}
      <button class="btn" data-act="groupmap" data-id="${esc(g.id)}">${allOn ? "Take all off the map" : "Put all on the map"}</button></div>
      <p class="d-status">${members.length} items, ${members.filter(m => S.scans.has(m.itemId)).length} read.</p>
      <ul class="refs">${members.map(m => { const lake = holdsData(m.type), k = `group|${m.id}`, open = lake && S.ddOpen.has(k); return `<li><div class="ref-line">${visBox(m.id, m.label)}<span class="st ${stClass(m)}"></span><button class="ref" data-node="${esc(m.id)}"><span>${esc(m.label)}</span></button>${lake ? `<button class="dd" data-dd="${esc(k)}" data-lh="${esc(m.id)}" aria-expanded="${open}" title="${open ? "Hide" : "Show"} its tables and folders">${CHEV}</button>` : ""}${S.scans.get(m.itemId) ? `<span class="muted" style="margin-left:auto;font-size:11.5px">${esc((S.scans.get(m.itemId).summary || "").slice(0, 60))}</span>` : ""}</div>${open ? lakeDropdown(m, k) : ""}</li>`; }).join("")}</ul>`;
  }
  function edgeDetails() {
    const e = V.edges.find(x => x.id === S.selEdge);
    if (!e) return overview();
    const s = S.nodes.get(e.source), t = S.nodes.get(e.target), st = EDGE[e.kind];
    const ev = e.members.flatMap(m => (m.evidence || []).map(x => ({...x, pair: linkSentence(m.kind, S.nodes.get(m.source) || {}, S.nodes.get(m.target) || {})})));
    void st;
    return `<div class="d-type">Link</div><h2 class="d-title">${esc(linkSentence(e.kind, s, t))}</h2>
      <div class="d-actions"><button class="btn" data-node="${esc(s.id)}">Select ${esc(s.label)}</button><button class="btn" data-node="${esc(t.id)}">Select ${esc(t.label)}</button></div>
      <div class="d-sec">Where it was found <small>${ev.length}</small></div>
      <div class="ev">${ev.map(x => `<div>${esc(x.where || "")}${x.verb ? `, ${esc(x.verb)}` : ""}${e.members.length > 1 ? `, ${esc(x.pair)}` : ""}</div>${x.code ? `<code>${esc(x.code)}</code>` : ""}`).join("") || '<div>Notebook settings.</div>'}</div>`;
  }
  function renderDetails() {
    S.ddSecIds = new Map();
    renderDetailsInner();
    if (S.ws && !S.selEdge && (S.multi.size > 1 || (S.sel && S.nodes.has(S.sel)))) {
      const html = focusSection(S.multi.size > 1 ? new Set(S.multi) : new Set([S.sel]));
      if (html) $("#detailsBody").insertAdjacentHTML("beforeend", html);
    }
    const pn = S.pinned && S.nodes.get(S.pinned);
    if (pn && S.ws && S.sel !== S.pinned)                      // the highlight belongs to another item
      $("#detailsBody").insertAdjacentHTML("afterbegin", `<div class="pin-note">${PIN_SVG}<span>The highlight is pinned on <button class="ref" data-node="${esc(pn.id)}"><span>${esc(pn.fullName || pn.label)}</span></button></span><button class="btn small" data-act="unpin">Unpin</button></div>`);
    markFocus(); markHover();
    for (const el of $("#detailsBody").querySelectorAll('[data-mixed="true"]')) el.indeterminate = true;
  }
  // Everything lit on the map by the current selection that the lists above don't already cover:
  // the whole upstream / downstream chain, items first, then tables and folders.
  function focusSection(exclude) {
    const act = S.active;
    if (!act || act.size < 2) return "";
    const order = n => n.kind === "item" ? 0 : isTable(n) ? 1 : 2;
    const list = [...act].filter(id => !exclude.has(id)).map(id => S.nodes.get(id))
      .filter(n => n && n.kind !== "group" && V.vis.has(n.id))
      .sort((a, b) => order(a) - order(b) || String(a.type).localeCompare(String(b.type)) || byLabel(a, b));
    if (!list.length) return "";
    return `<details class="focus-list"${S.focusOpen ? " open" : ""}><summary class="d-sec">Highlighted on the map <small>${list.length}${S.pinned ? `, pinned on ${esc((S.nodes.get(S.pinned) || {}).label || "")}` : ""}</small></summary>
      <p class="focus-note">Names in <b><i>bold italic</i></b> anywhere in this panel are highlighted on the map.</p>
      <ul class="refs">${list.map(n => refRow(n.id, [], "", "focus")).join("")}</ul></details>`;
  }
  // Rows whose item is highlighted on the map: one size larger, bold and italic (see app.css)
  function markFocus() {
    const box = $("#detailsBody"), act = S.active;
    for (const el of box.querySelectorAll(".focus")) el.classList.remove("focus");
    if (!act) return;
    for (const el of box.querySelectorAll("[data-node]")) {
      const id = el.dataset.node;
      if (act.has(id) && V.vis.has(id)) (el.closest("li, tr") || el).classList.add("focus");
    }
  }
  // The row of the item under the mouse, whether the mouse is on the map or in the panel
  function markHover() {
    const box = $("#detailsBody");
    for (const el of box.querySelectorAll(".hl")) el.classList.remove("hl");
    if (!S.hover) return;
    for (const el of box.querySelectorAll("[data-node]")) if (el.dataset.node === S.hover) (el.closest("li, tr") || el).classList.add("hl");
  }
  // several nodes selected (selection box, or Shift+click)
  function multiDetails() {
    const list = [...S.multi].map(id => S.nodes.get(id)).filter(Boolean)
      .sort((a, b) => String(a.kind).localeCompare(String(b.kind)) || String(a.type).localeCompare(String(b.type)) || byLabel(a, b));
    const counts = new Map();
    for (const n of list) { const t = isTable(n) ? (n.kind === "table" ? "table" : "folder") : n.kind === "group" ? "group" : n.kind === "schema" ? "schema" : typeName(n.type).toLowerCase(); counts.set(t, (counts.get(t) || 0) + 1); }
    const what = [...counts.entries()].map(([t, c]) => `${c} ${t}${c === 1 ? "" : "s"}`).join(", ");
    const unread = list.filter(n => n.kind === "item" && !n.external && n.scannable && !S.scans.has(n.itemId)).length;
    return `<div class="d-type">Selection</div><h2 class="d-title">${list.length} selected</h2>
      <p class="d-status">${esc(what)}. Drag any of them to move them together; Shift+click adds or removes one.</p>
      <div class="d-actions"><button class="btn" data-act="zoomsel">Zoom to them</button><button class="btn" data-act="focusnow" title="Show only what is highlighted; your tickboxes don't change">${S.focusMode ? "Leave focus" : "Focus on the highlighted"}</button>
        <button class="btn" data-act="hidesel">Take off the map</button>${unread ? `<button class="btn" data-act="readsel">Read the ${unread} not read yet</button>` : ""}
        ${readIds(list).length ? `<button class="btn" data-act="unloadsel">Unload the ${readIds(list).length} read</button>` : ""}
        <button class="btn" data-act="clearsel">Clear selection</button></div>
      <ul class="refs">${list.map(n => refRow(n.id, [], "", "sel")).join("")}</ul>`;
  }
  function onlySelection() {
    const keep = new Set(S.multi);
    for (const n of S.nodes.values()) if (n.kind === "item" && !n.external) onMap(n.id, false);
    for (const id of keep) {
      const n = S.nodes.get(id);
      if (!n) continue;
      if (isTable(n)) { onMap(id, true); if (n.parent) onMap(n.parent, true); }
      else if (n.kind === "item") showWithLakes(id);
      else onMap(id, true);
    }
    afterVisibility();
    setTimeout(() => fit(true, keep), 60);
  }
  function renderAll() { renderTree(); renderDetails(); renderTitle(); renderColumns(); requestDraw(); }

  // ---- empty states. The start page has two ways in: a workspace's address, or a saved project.
  function showEmpty(mode, err, title = "", text = "") {
    if (currentView !== "map") showView("map");             // the start page, loading and errors are on the map's tab
    const box = $("#empty");
    box.hidden = false; box.dataset.mode = mode;
    $("#titleblock").hidden = true;
    if (document.body.classList.toggle("starting", !S.ws)) resize();     // nothing open: the page has the whole window
    if (mode === "loading") { box.innerHTML = `<div class="empty-card"><div class="spinner"></div><h1>${esc(title || "Reading the workspace")}</h1><p>${esc(text || "Fetching its list of items. Nothing inside them is read until you select one.")}${!text && !S.hello.signedIn ? " If the Microsoft sign-in page opens in your browser, sign in there first." : ""}</p></div>`; return; }
    if (mode === "nokey") { box.innerHTML = `<div class="empty-card"><h1>Open the address the app printed</h1><p>This page only works at the address Fabric Explorer prints when it starts (it ends with <code>#k=…</code>). Start it with <code>python run.py</code>.</p></div>`; return; }
    const errHtml = mode === "error" ? `<div class="error-box"><strong>${esc(err.message)}</strong>${err.hint ? `<div>${esc(err.hint)}</div>` : ""}</div>` : "";
    const back = S.ws ? `<button id="startBack" class="btn start-back" title="Back to the map (Esc)">Back to ${esc((currentProject() || S.ws).name)}</button>` : "";
    box.innerHTML = `<div class="empty-card start-card">${back}
      <h1>${esc(mode === "error" ? title || "That workspace couldn't be opened" : "Fabric Explorer")}</h1>${errHtml}
      <div class="start-grid">
        <section class="start-sec" aria-labelledby="startNew">
          <h2 id="startNew"><span class="num">1</span>Open a workspace</h2>
          <p>Open the workspace in Fabric or Power BI, copy the address from the browser, and paste it here. It's read with your own sign-in.</p>
          <div class="paste-row"><input id="emptyLink" type="text" spellcheck="false" autocomplete="off" placeholder="https://app.fabric.microsoft.com/groups/…" aria-label="Workspace address"><button id="emptyGo" class="btn primary">Open</button></div>
          <p id="emptyMsg" class="msg" role="status"></p>
        </section>
        <section class="start-sec" aria-labelledby="startSaved">
          <h2 id="startSaved"><span class="num">2</span>Open a saved project</h2>
          <p>Everything read before, and the map as it was left. Nothing in it is read from Fabric again.</p>
          <ul id="projList" class="proj-list"><li class="proj-none">Looking for saved projects…</li></ul>
          <p class="start-foot"><button id="projDir" class="linkish" type="button">Show the projects folder</button><span id="projDirPath" class="muted"></span></p>
        </section>
      </div></div>`;
    const input = $("#emptyLink"), msg = $("#emptyMsg");
    $("#emptyGo").onclick = () => openLink(input.value, msg);
    input.onkeydown = ev => { if (ev.key === "Enter") openLink(input.value, msg); };
    input.onpaste = () => setTimeout(() => openLink(input.value, msg), 0);
    $("#projDir").onclick = showProjectsFolder;
    if ($("#startBack")) $("#startBack").onclick = hideStart;
    renderProjects();
    setTimeout(() => input.focus(), 30);
  }
  function hideEmpty() {
    const box = $("#empty");
    box.hidden = true; box.innerHTML = ""; box.dataset.mode = "";
    if (document.body.classList.contains("starting")) { document.body.classList.remove("starting"); resize(); }
  }

  // ---- legend
  function buildLegend() {
    const line = (kind) => { const st = EDGE[kind]; return `<svg viewBox="0 0 34 12"><line x1="1" y1="6" x2="${st.arrow ? 26 : 33}" y2="6" stroke="var(--c-${st.color})" stroke-width="${st.w + 0.3}" stroke-dasharray="${st.dash.join(" ")}"/>${st.arrow ? `<path d="M33 6l-8-4v8z" fill="var(--c-${st.color})"/>` : ""}</svg>`; };
    const box = (dash, stroke) => `<svg viewBox="0 0 34 12"><rect x="3" y="1" width="28" height="10" rx="2" fill="var(--c-card)" stroke="var(--c-${stroke})" stroke-width="1.2" stroke-dasharray="${dash}"/></svg>`;
    $("#legendGrid").innerHTML = [
      [line("read"), "Reads: data in"], [line("write"), "Writes: data out"], [line("run"), "Runs or refreshes"],
      [line("model_source"), "Feeds a model or report"], [line("shortcut"), "Shortcut"], [line("default_lakehouse"), "Default lakehouse"],
      [box("4 3", "ink"), "Not read yet"], [box("", "ink"), "Read"], [box("", "error"), "Couldn't be read"],
    ].map(([g, t]) => `${g}<span>${esc(t)}</span>`).join("");
  }

  // ---- requests log
  let logTimer = 0;
  async function refreshLog() {
    try {
      const r = await api(`/api/log?since=${S.logLast}`);
      if (r.entries.length) { S.logRows = r.entries.reverse().concat(S.logRows).slice(0, 300); S.logLast = r.last; }
      $("#logCount").textContent = r.last;
      if (!$("#logBody").hidden) renderLog();
    } catch { /* the page shows errors where they matter */ }
  }
  function renderLog() {
    $("#logRows").innerHTML = S.logRows.map(e => `<tr><td>${esc(new Date(e.t * 1000).toLocaleTimeString())}</td><td>${esc(e.api)}</td><td>${esc(e.method)}</td><td class="${e.status >= 400 || e.status === 0 ? "bad" : ""}">${esc(e.status || "failed")}</td><td>${esc(e.ms)} ms</td><td class="path">${esc(e.path)}</td></tr>`).join("");
  }

  // ---- search
  let searchHits = [], searchOn = -1;
  function runSearch() {
    const q = $("#search").value.trim().toLowerCase(), list = $("#searchList");
    if (!q || !S.ws) { list.hidden = true; return; }
    const pool = [...S.nodes.values()].filter(n => n.kind !== "group");
    searchHits = pool.filter(n => (n.fullName || n.label).toLowerCase().includes(q))
      .sort((a, b) => (a.label.toLowerCase().startsWith(q) ? 0 : 1) - (b.label.toLowerCase().startsWith(q) ? 0 : 1) || a.label.localeCompare(b.label)).slice(0, 14);
    searchOn = searchHits.length ? 0 : -1;
    list.innerHTML = searchHits.length ? searchHits.map((n, i) => `<li><button data-hit="${i}" class="${i === searchOn ? "on" : ""}"><span class="st ${n.kind === "item" ? stClass(n) : "ok"}" style="${n.kind !== "item" ? `background:${esc(colorOf(n))}` : ""}"></span><span>${esc(n.fullName || n.label)}</span><small>${esc(n.kind === "item" ? typeName(n.type) : n.kind === "table" ? "Table" : n.kind === "file" ? "Folder" : "")}</small></button></li>`).join("")
      : '<li class="muted" style="padding:8px">Nothing found. Tables appear once something that uses them has been read.</li>';
    list.hidden = false;
  }
  function pickHit(i) { const n = searchHits[i]; if (!n) return; $("#searchList").hidden = true; $("#search").value = ""; if (currentView !== "map") host.reveal(n.id); else reveal(n.id); }

  // ---- export
  function download(name, text, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], {type}));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function exportMap(kind) {
    if (!S.ws) return;
    const safe = S.ws.name.replace(/[^\w.-]+/g, "_");
    const nm = id => { const n = S.nodes.get(id); return n ? (n.fullName || n.label) : id; };
    const tp = id => { const n = S.nodes.get(id); return n ? (n.kind === "item" ? n.type : n.kind) : ""; };
    if (kind === "csv") {
      const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const rows = [["from_type", "from", "relationship", "to_type", "to", "found_in", "how", "code"]];
      for (const e of S.edges.values()) {
        const evs = e.evidence && e.evidence.length ? e.evidence : [{}];
        for (const ev of evs) rows.push([tp(e.source), nm(e.source), e.kind, tp(e.target), nm(e.target), ev.where || "", ev.verb || "", ev.code || ""]);
      }
      download(`${safe}_relationships.csv`, "\ufeff" + rows.map(r => r.map(q).join(",")).join("\r\n"), "text/csv");
    } else {
      const nodes = [...S.nodes.values()].filter(n => n.kind !== "group").map(({x, y, vx, vy, w, h, fixed, dataLinked, anchor, color, ...rest}) => rest);
      download(`${safe}_map.json`, JSON.stringify({workspace: S.ws, exportedAt: new Date().toISOString(), nodes, edges: [...S.edges.values()].map(({from, ...e}) => ({...e, readFrom: from}))}, null, 2), "application/json");
    }
  }

  // ---- pop-overs
  // ---- right-click menu on map items. To add an action, add an entry to menuItems().
  const menu = $("#ctxMenu");
  function menuItems(n) {
    const many = S.multi.size > 1 && S.multi.has(n.id), items = [];
    if (!many && n.kind === "item" && holdsData(n.type)) {      // how much of it is open, the current one ticked
      const st = lakeState(n.id);
      items.push({label: `Collapsed: just the ${n.type === "Warehouse" ? "warehouse" : "lakehouse"}`, on: st === "collapsed", run: () => collapseLake(n.id)});
      if (!n.external) items.push({label: "Folders only, each collapsed", on: st === "folders", run: () => expandLake(n.id, true)});
      items.push({label: n.external ? "All its known datasets" : "Folders and all datasets", on: st === "all", run: () => expandLake(n.id)});
      items.push({sep: true});
      items.push({label: "Linked tables only", check: true, on: S.linkedOnly.has(n.id), run: () => setLinkedOnly(n.id, !S.linkedOnly.has(n.id))});
      items.push({sep: true});
    }
    if (!many && n.kind === "schema") {
      items.push({label: folderOpen(n.id) ? "Collapse: hide its datasets" : "Expand: show its datasets", run: () => toggleNode(n)});
      items.push({sep: true});
    }
    if (!many && n.kind === "heading") {                       // a folder heading: its datasets on or off
      const ids = sectionTables(n.parent, n.sec).map(t => t.id), open = ids.length > 0 && ids.every(id => V.vis.has(id));
      items.push({label: open ? "Collapse: hide its datasets" : "Expand: show its datasets", run: () => setDataOnMap(ids, !open)});
      items.push({sep: true});
    }
    const ct = colTargets(n, many), cols = ct.show;            // columns on the map, for one table or many
    if (cols.length || ct.hide.length) {
      const what = c => !many && n.kind === "table" ? "" : ` (${c} table${c === 1 ? "" : "s"})`;
      if (cols.some(id => S.colsOnMap.get(id) !== "all")) items.push({label: `Show columns${what(cols.length)}`, run: () => setColsOnMap(cols, "all")});
      if (cols.some(id => S.colsOnMap.get(id) !== "used") && cols.some(id => [...modelUse(id).values()].some(u => !u.hidden)))
        items.push({label: `Show columns in use${what(cols.length)}`, run: () => setColsOnMap(cols, "used")});
      if (ct.hide.length) items.push({label: `Hide columns${what(ct.hide.length)}`, run: () => setColsOnMap(ct.hide, "off")});
      items.push({sep: true});
    }
    if (n.kind === "heading") { if (items.length && items[items.length - 1].sep) items.pop(); return items; }
    if (!many && isTable(n)) {
      const cur = S.sel === n.id ? S.threadDir : null;
      for (const [dir, label] of [["both", "Show its thread: inputs and outputs"], ["in", "Show where it comes from (inputs)"], ["out", "Show where it goes (outputs)"]])
        items.push({label, on: cur === dir, run: () => { S.threadDir = dir; store.set("threadDir", dir); revealLineage(n.id); }});
      items.push({sep: true});
    } else if (!many && n.kind !== "group") { items.push({label: "Show its lineage", run: () => revealLineage(n.id)}); items.push({sep: true}); }
    if (!many && n.kind === "item" && (n.type === "Notebook" || n.type === "DataPipeline") && !n.external && n.scannable)
      items.push({label: "Focus on column lineage", run: () => showView("notebooks", {mode: "notebook", notebookId: n.itemId})}, {sep: true});
    if (!many && n.kind === "item" && (n.type === "SemanticModel" || n.type === "Report") && !n.external)
      items.push({label: "Show its column changes", run: () => showView("columns", {mode: "datasets", focus: "item:" + n.itemId})}, {sep: true});
    if (!many && n.kind === "table") items.push({label: "Show its column changes", run: () => showView("columns", {mode: "datasets", focus: n.id})}, {sep: true});
    if (!many && n.kind !== "group") {
      if (S.pinned === n.id) items.push({label: "Unpin its highlight", run: unpinHighlight});
      else items.push({label: "Pin its highlight (stays while you click others)", run: () => pinHighlight(n.id)});
    }
    if (S.pinned && S.pinned !== n.id) items.push({label: `Unpin the highlight on ${(S.nodes.get(S.pinned) || {}).label || "?"}`, run: unpinHighlight});
    if (S.focusMode) items.push({label: "Leave focus mode", run: leaveFocus});
    else items.push({label: "Focus on what's highlighted", run: () => { if (!S.active || !S.active.has(n.id)) select(n.id, false); enterFocus(); }});
    items.push({sep: true});
    items.push({label: many ? `Remove the ${S.multi.size} selected from view` : "Remove from view", run: () => removeFromView(many ? [...S.multi] : [n.id])});
    const toUnload = readIds(many ? [...S.multi].map(id => S.nodes.get(id)) : [n]);
    if (toUnload.length) items.push({label: many ? `Refresh the ${toUnload.length} read ones` : "Refresh (read it again from Fabric)", run: () => refreshItems(toUnload)});
    else if (!many && isTable(n)) {
      const p = S.nodes.get(n.parent);
      if (p && p.kind === "item" && !p.external && S.scans.has(p.itemId)) items.push({label: `Refresh its lakehouse (${p.label})`, run: () => refreshItems([p.itemId])});
    }
    if (toUnload.length) items.push({label: many ? `Unload the ${toUnload.length} read ones` : "Unload (back to not read)", run: () => unload(toUnload)});
    if (!many && n.url) items.push({label: "Open in Fabric", run: () => openUrl(n)});
    return items;
  }
  // collapsed (nothing of it on the map), folders (folders, no datasets), all, or some (the datasets something uses)
  function lakeState(lid) {
    if (S.linkedOnly.has(lid)) return "linked";            // its own tick in the menu
    const d = lakeData(lid), shown = d.filter(x => V.vis.has(x.id)).length;
    if (!shown) return S.folderMode.has(lid) ? "folders" : "collapsed";
    return lakeOpen(lid) ? "all" : "some";
  }
  function menuSub(n) {
    if (n.kind === "item" && holdsData(n.type)) {
      const d = lakeData(n.id), on = d.filter(x => V.vis.has(x.id)).length;
      if (!n.external && n.scannable && !S.scans.has(n.itemId)) return "Not read yet: its datasets load when you open it";
      return `${on} of ${d.length} dataset${d.length === 1 ? "" : "s"} on the map${S.folderMode.has(n.id) ? ", folders shown" : ""}${S.linkedOnly.has(n.id) ? ", linked only" : ""}`;
    }
    if (n.kind === "schema") { const ids = folderIds(n.id); return `${ids.filter(id => V.vis.has(id)).length} of ${ids.length} datasets on the map`; }
    if (n.kind === "heading") { const ids = sectionTables(n.parent, n.sec); return `${ids.filter(t => V.vis.has(t.id)).length} of ${ids.length} datasets on the map`; }
    return "";
  }
  // The tables a right-click works on for columns: the table itself, a folder's or a lakehouse's tables on
  // the map, the lakehouses of a group, or all of that for a selection. Only tables whose columns can be read.
  // The tables a right-click works on for columns: the table itself, a folder's (node or heading) or a
  // lakehouse's tables, the lakehouses of a group, or all of that for a selection. "show" holds the ones on
  // the map; "hide" every one with columns on, also tables collapsed away under a folder.
  const sectionTables = (lid, sec) => lakeData(lid).filter(t => secKeyOf(t) === sec);
  function colTargets(n, many) {
    const show = new Set(), hide = new Set();
    const table = t => { if (!t || t.kind !== "table" || !colKey(t)) return; if (V.vis.has(t.id)) show.add(t.id); if (S.colsOnMap.has(t.id)) hide.add(t.id); };
    const add = m => {
      if (!m) return;
      if (m.kind === "table") table(m);
      else if (m.kind === "schema" || m.kind === "heading") for (const t of sectionTables(m.parent, m.sec)) table(t);
      else if ((m.kind === "item" && holdsData(m.type)) || m.kind === "external" || m.external) for (const t of lakeData(m.id)) table(t);
      else if (m.kind === "group") for (const id of m.members) { const x = S.nodes.get(id); if (x && holdsData(x.type)) add(x); }
    };
    if (many) for (const id of S.multi) add(S.nodes.get(id)); else add(n);
    return {show: [...show], hide: [...hide]};
  }
  // A folder heading in a lakehouse column (shown when Folders is off): right-clicking it works like a folder
  function hitHeading(p) {
    if (S.view.k < 0.42) return null;
    for (const lane of LANES) for (const sc of lane.sections) {
      const f = !sc.node && sc.first && S.nodes.get(sc.first);
      if (!f || !V.vis.has(f.id)) continue;
      const top = f.y - f.h / 2;
      if (p.x >= f.x - f.w / 2 && p.x <= f.x + f.w / 2 && p.y >= top - 19 && p.y <= top - 1) {
        const lh = S.nodes.get(lane.id), sec = sc.label === "Files" ? "files" : "t:" + sc.label;
        return {id: `heading:${lane.id}|${sec}`, kind: "heading", label: sc.label, parent: lane.id, sec, fullName: `${lh ? lh.label : ""} · ${sc.label}`};
      }
    }
    return null;
  }
  function removeFromView(ids) {
    for (const id of ids) {
      const n = S.nodes.get(id);
      if (!n) continue;
      if (n.kind === "group") { for (const m of n.members) { const it = S.nodes.get(m); if (it && holdsData(it.type)) resetLake(m); onMap(m, false); } S.expanded.delete(id); }
      else if (n.kind === "schema") S.folderVis.set(id, false);
      else if (n.kind === "item" && holdsData(n.type) && !n.external) { resetLake(id); onMap(id, false); }
      else onMap(id, false);
    }
    if (ids.some(isSel)) { S.sel = null; S.multi = new Set(); S.selEdge = null; }
    afterVisibility();
  }
  function openMenu(n, x, y) {
    const items = menuItems(n);
    menu._items = items;
    const sub = menuSub(n);
    menu.innerHTML = `<div class="ctx-title">${esc(n.fullName || n.label)}${sub ? `<small>${esc(sub)}</small>` : ""}</div>` +
      items.map((it, i) => it.sep ? '<hr class="ctx-sep">' : `<button role="${it.check ? "menuitemcheckbox" : it.on === undefined ? "menuitem" : "menuitemradio"}" ${it.on !== undefined ? `aria-checked="${it.on}"` : ""} data-mi="${i}"><span class="ctx-check">${it.on ? "\u2713" : ""}</span>${esc(it.label)}</button>`).join("");
    menu.hidden = false;
    const r = $("#stage").getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x - r.left, r.width - menu.offsetWidth - 6))}px`;
    menu.style.top = `${Math.max(4, Math.min(y - r.top, r.height - menu.offsetHeight - 6))}px`;
    hideTip();
    const first = menu.querySelector("button");
    if (first) first.focus();
  }
  function closeMenu() {
    if (!menu.hidden) { menu.hidden = true; menu.innerHTML = ""; }
    if (floatMenu && !floatMenu.hidden) { floatMenu.hidden = true; floatMenu.innerHTML = ""; }
  }
  // The other tabs' right-click menu: the same menu, floating over the page ({title, sub, items})
  let floatMenu = null;
  function openMenuAt(spec, x, y) {
    if (!floatMenu) {
      floatMenu = document.createElement("div");
      floatMenu.id = "ctxFloat"; floatMenu.className = menu.className; floatMenu.setAttribute("role", "menu");
      floatMenu.hidden = true;
      document.body.appendChild(floatMenu);
      floatMenu.addEventListener("click", ev => {
        const b = ev.target.closest("[data-mi]");
        if (!b) return;
        const it = floatMenu._items[+b.dataset.mi];
        closeMenu(); it.run();
      });
      floatMenu.addEventListener("keydown", ev => {
        const list = [...floatMenu.querySelectorAll("button")], i = list.indexOf(document.activeElement);
        if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); list[(i + (ev.key === "ArrowDown" ? 1 : -1) + list.length) % list.length].focus(); }
        else if (ev.key === "Escape") closeMenu();
      });
    }
    closeMenu();
    floatMenu._items = spec.items;
    floatMenu.innerHTML = `<div class="ctx-title">${esc(spec.title || "")}${spec.sub ? `<small>${esc(spec.sub)}</small>` : ""}</div>` +
      spec.items.map((it, i) => it.sep ? '<hr class="ctx-sep">' : `<button role="menuitem" data-mi="${i}"><span class="ctx-check"></span>${esc(it.label)}</button>`).join("");
    floatMenu.hidden = false;
    floatMenu.style.left = `${Math.max(4, Math.min(x, innerWidth - floatMenu.offsetWidth - 6))}px`;
    floatMenu.style.top = `${Math.max(4, Math.min(y, innerHeight - floatMenu.offsetHeight - 6))}px`;
    hideTip();
    const first = floatMenu.querySelector("button");
    if (first) first.focus();
  }
  menu.addEventListener("click", ev => {
    const b = ev.target.closest("[data-mi]");
    if (!b) return;
    const it = menu._items[+b.dataset.mi];
    closeMenu(); it.run();
  });
  menu.addEventListener("keydown", ev => {
    const list = [...menu.querySelectorAll("button")], i = list.indexOf(document.activeElement);
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); list[(i + (ev.key === "ArrowDown" ? 1 : -1) + list.length) % list.length].focus(); }
    else if (ev.key === "Escape") { closeMenu(); canvas.focus(); }
  });
  document.addEventListener("pointerdown", ev => {
    if ((!menu.hidden || (floatMenu && !floatMenu.hidden)) && !ev.target.closest("#ctxMenu, #ctxFloat")) closeMenu();
  }, true);
  window.addEventListener("blur", closeMenu);
  function closePops(except) {
    closeMenu();
    for (const [btn, pop] of [["#wsButton", "#wsPop"], ["#projButton", "#projPop"], ["#layoutBtn", "#layoutMenu"], ["#viewBtn", "#viewMenu"], ["#exportBtn", "#exportMenu"]]) {
      if (pop === except) continue;
      $(pop).hidden = true; $(btn).setAttribute("aria-expanded", "false");
    }
    if (except !== "#searchList") $("#searchList").hidden = true;
  }
  function togglePop(btn, pop) {
    const open = $(pop).hidden;
    closePops(pop);
    $(pop).hidden = !open; $(btn).setAttribute("aria-expanded", String(open));
    return open;
  }

  // ============================================================ views: the map, and others in their own module
  // Another view (the Column-Level Lineage tab, web/cll/) registers itself and uses the app through
  // `host` only: the API, the workspace's items, lakehouse colours, reading items, showing on the map.
  const views = {}, listeners = {workspace: [], scan: []};
  let currentView = "map";
  document.body.dataset.activeView = "map";
  function emit(name, arg) { for (const fn of listeners[name] || []) { try { fn(arg); } catch (err) { console.error(err); } } }
  function showView(name, args) {
    if (name !== "map" && !views[name]) return;
    if (name !== "map") hideStart();                        // the start page is the map's: another tab takes its place
    currentView = name;
    document.body.dataset.activeView = name;
    $("#mapLayout").hidden = name !== "map";
    for (const [v, view] of Object.entries(views)) { if (v === name) view.show(args || {}); else view.hide(); }
    for (const b of document.querySelectorAll(".view-tabs [data-view]")) b.setAttribute("aria-selected", String(b.dataset.view === name));
    store.set("view", name);
    closePops(); hideTip();
    if (name === "map") { requestAnimationFrame(resize); history.replaceState(null, "", "#" + hashOf({}, true)); }
  }
  // A link's view is shown when both are ready, whichever comes last: its workspace, or this view's module
  function registerView(name, view) {
    views[name] = view;
    if (pendingLink && name === pendingLink.view && S.ws && (!pendingLink.ws || pendingLink.ws === S.ws.id)) {
      const args = pendingLink; pendingLink = null; showView(name, args);
    }
  }                                                           // the map is the start page: the workspace is chosen there
  // #v=columns&m=notebook&nb=<item>&s=full&o=1&c=<column> ... : what a link to a view says (cll/view.mjs makes them)
  function viewArgs(p) {
    const v = p.get("v");
    if (v !== "columns" && v !== "notebooks") return null;
    const view = v === "notebooks" || (p.get("m") === "notebook" && p.get("nb")) ? "notebooks" : "columns";
    return {link: true, view, mode: view === "columns" ? "datasets" : "notebook", notebookId: p.get("nb") || "",
      scope: p.get("s") || "", focus: p.get("f") || "", dsScope: p.get("ds") || "", direction: p.get("d") || "",
      allColumns: p.get("a") === "1", changedOnly: p.get("o") === "1", focusMode: p.get("x") === "1", bundled: p.get("b") === "1",
      select: p.get("c") || "", node: p.get("n") || "", ws: (p.get("ws") || "").toLowerCase()};
  }
  let pendingLink = viewArgs(HASH);
  // another workspace opens as any other would: offering its saved project, asking about unsaved changes
  function openViewLink(text) {
    const m = /#(.*)$/.exec(String(text || "").trim());
    if (!m || !/(^|&)(ws|v)=/.test(m[1])) return false;
    const p = new URLSearchParams(m[1]), args = viewArgs(p), ws = (p.get("ws") || "").toLowerCase();
    if (ws && (!S.ws || S.ws.id !== ws)) { pendingLink = args; openOrOffer(ws, "", null).catch(err => toast(err.message)); }
    else if (args) showView(args.view, args);
    return true;
  }
  function hashOf(params, withKey) {
    const h = new URLSearchParams();
    if (withKey && KEY && HASH.get("k")) h.set("k", KEY);
    if (S.ws) h.set("ws", S.ws.id);
    for (const [k, v] of Object.entries(params || {})) {
      if (v !== "" && v !== undefined && v !== null && v !== false) h.set(k, v === true ? "1" : String(v));
    }
    return h.toString();
  }
  const host = {
    api, store,
    workspaceId: () => S.ws ? S.ws.id : "",
    workspaceName: () => S.ws ? S.ws.name : "",
    items: type => [...S.nodes.values()].filter(n => n.kind === "item" && !n.external && n.type === type).sort((a, b) => a.label.localeCompare(b.label, undefined, {numeric: true})),
    readState: itemId => S.busy.has(itemId) ? "busy" : ((S.scans.get(itemId) || {}).status || ""),
    busyCount: () => S.busy.size,
    colorOf: (id, label) => lakeColor(S.nodes.get(id) || {id: id || label || "?", label: label || "", kind: "item"}),
    read: itemId => { if (itemId && S.ws && !S.scans.has(itemId) && !S.busy.has(itemId)) { S.quietReads.add(itemId); enqueue(itemId); } },
    readAll: types => {
      const want = [].concat(types);
      const ids = [...S.nodes.values()].filter(n => n.kind === "item" && !n.external && want.includes(n.type) && n.scannable && !S.scans.has(n.itemId) && !S.busy.has(n.itemId)).map(n => n.itemId);
      for (const id of ids) { S.quietReads.add(id); enqueue(id); }
      return ids.length;
    },
    refresh: itemId => refreshItems([itemId]),
    // read again from Fabric: items whose column lineage a project saved by an earlier version didn't keep
    reread: ids => { const ok = [...new Set(ids || [])].filter(id => S.scans.has(id) && !S.busy.has(id)); if (ok.length) refreshItems(ok); return ok.length; },
    reveal: id => { showView("map"); if (id && S.nodes.get(id)) setTimeout(() => reveal(id), 80); },
    open: url => { if (url) openExternal(url); },             // in the app's own window: in your normal browser
    on: (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); },
    toggleTheme: () => $("#theme").click(),
    toast: msg => toast(msg),
    showView: (name, args) => showView(name, args),
    menu: (spec, x, y) => openMenuAt(spec, x, y),
    setHash: params => history.replaceState(null, "", "#" + hashOf(params, true)),
    link: params => `${location.origin}${location.pathname}#${hashOf(params, false)}`,
  };

  // ============================================================ wiring
  function bind() {
    $("#wsButton").onclick = () => {
      if (togglePop("#wsButton", "#wsPop")) { $("#wsLinkMsg").textContent = ""; setTimeout(() => $("#wsLink").focus(), 20); renderWsList($("#wsList"), $("#wsFilter")); }
    };
    $("#wsLinkGo").onclick = () => openLink($("#wsLink").value, $("#wsLinkMsg"));
    $("#wsLink").onkeydown = ev => { if (ev.key === "Enter") openLink($("#wsLink").value, $("#wsLinkMsg")); };
    $("#wsLink").onpaste = () => setTimeout(() => openLink($("#wsLink").value, $("#wsLinkMsg")), 0);
    $("#home").onclick = showStart;
    $("#projButton").onclick = openProjPop;
    $("#projSave").onclick = () => saveProject($("#projName").value);
    $("#projName").onkeydown = ev => { if (ev.key === "Enter") saveProject($("#projName").value); };
    $("#projFolder").onclick = showProjectsFolder;
    $("#projStart").onclick = showStart;
    document.addEventListener("click", ev => {
      const pj = ev.target.closest("[data-proj]");
      if (pj) { openProject(pj.dataset.proj, "", pj.dataset.pws || ""); return; }
      const ws = ev.target.closest("[data-ws]");
      if (ws) {
        if (S.ws && S.ws.id === ws.dataset.ws) closePops();
        else openOrOffer(ws.dataset.ws, "", ws.closest("#wsPop") ? $("#wsLinkMsg") : null).catch(err => toast(err.message));
        return;
      }
      if (!ev.target.closest(".ws, .proj, .menu, .search")) closePops();
    });
    $("#reload").onclick = () => { if (S.ws) openWorkspace(S.ws.id, "", true); };
    for (const b of document.querySelectorAll(".view-tabs [data-view]")) b.onclick = () => showView(b.dataset.view);
    $("#fit").onclick = () => fit();
    $("#focusBtn").onclick = () => { if (S.focusMode) leaveFocus(); else enterFocus(); };
    $("#focusLeave").onclick = () => leaveFocus();
    $("#pinOff").onclick = () => unpinHighlight();
    $("#relayout").onclick = () => { moves().clear(); S.rowOrder.clear(); S.secOrder.clear(); S.focusIds = null; layoutStructured(true); };
    $("#layoutBtn").onclick = () => togglePop("#layoutBtn", "#layoutMenu");
    $("#layoutMenu").onclick = ev => { const b = ev.target.closest("[data-layout]"); if (b) { closePops(); setLayout(Number(b.dataset.layout)); } };
    $("#viewBtn").onclick = () => togglePop("#viewBtn", "#viewMenu");
    $("#exportBtn").onclick = () => togglePop("#exportBtn", "#exportMenu");
    $("#exportMenu").onclick = ev => { const b = ev.target.closest("[data-export]"); if (b) { exportMap(b.dataset.export); closePops(); } };
    $("#theme").onclick = () => applyTheme(document.documentElement.dataset.theme === "blueprint" ? "sheet" : "blueprint");
    for (const box of document.querySelectorAll("[data-opt]")) { box.checked = !!S.opts[box.dataset.opt]; box.onchange = () => setOpt(box.dataset.opt, box.checked); }
    for (const b of document.querySelectorAll("[data-hl]")) {
      b.setAttribute("aria-pressed", String(b.dataset.hl === S.hl));
      b.onclick = () => { S.hl = b.dataset.hl; store.set("hl", S.hl); for (const o of document.querySelectorAll("[data-hl]")) o.setAttribute("aria-pressed", String(o === b)); if (S.focusMode) refreshFocus(); computeActive(); renderDetails(); requestDraw(); refocus(); };
    }
    for (const b of document.querySelectorAll("[data-group]")) {
      b.setAttribute("aria-pressed", String(b.dataset.group === S.groupMode));
      b.onclick = () => { for (const o of document.querySelectorAll("[data-group]")) o.setAttribute("aria-pressed", String(o === b)); setGroupMode(b.dataset.group); };
    }
    $("#treeFilter").oninput = ev => { S.treeFilter = ev.target.value.trim().toLowerCase(); renderTree(); };
    $("#treeBody").addEventListener("change", ev => {
      const v = ev.target.closest("[data-vis]");
      if (v) { setNodeOnMap(v.dataset.vis, v.checked); return; }
      const sv = ev.target.closest("[data-secvis]");
      if (sv) { setDataOnMap(sectionIds(sv.dataset.secvis), sv.checked); return; }
      const fo = ev.target.closest("[data-folders]");
      if (fo) { setFolders(fo.dataset.folders, fo.checked); return; }
      const fv = ev.target.closest("[data-foldvis]");
      if (fv) { S.folderVis.set(fv.dataset.foldvis, fv.checked); afterVisibility(); return; }
      const g = ev.target.closest("[data-gvis]");
      if (g) { setGroupOnMap(g.dataset.gvis, g.checked); return; }
      const c = ev.target.closest("[data-contents]");
      if (c) setContents(c.dataset.contents, c.checked);
    });
    $("#treeBody").onclick = ev => {
      if (ev.target.closest("input, label.tick")) return;            // tickboxes act on change
      const dd = ev.target.closest("[data-tdd]");
      if (dd) {
        const id = dd.dataset.tdd, lh = S.nodes.get(id);
        if (S.treeDD.has(id)) S.treeDD.delete(id);
        else {
          S.treeDD.add(id);
          if (lh && lh.kind === "item" && !lh.external && lh.scannable && !S.scans.has(lh.itemId) && !S.busy.has(lh.itemId)) { S.quietReads.add(lh.itemId); enqueue(lh.itemId); }
        }
        renderTree(); return;
      }
      const t = ev.target.closest("[data-tgroup]");
      if (t) { const id = t.dataset.tgroup; S.treeOpen.has(id) ? S.treeOpen.delete(id) : S.treeOpen.add(id); renderTree(); return; }
      const sh = ev.target.closest("[data-sub]");
      if (sh) { S.subState.set(sh.dataset.sub, sh.dataset.open !== "true"); renderTree(); return; }
      const cb = ev.target.closest("[data-cols]");
      if (cb) { select(cb.dataset.cols, false); showColumns(cb.dataset.cols); return; }
      const r = ev.target.closest("[data-node]");
      if (r) reveal(r.dataset.node);
    };
    for (const b of document.querySelectorAll("[data-tab]")) b.onclick = () => setLeftTab(b.dataset.tab);
    $("#detailsBody").addEventListener("mouseover", ev => {
      const el = ev.target.closest("[data-node]"), id = el && V.vis.has(el.dataset.node) ? el.dataset.node : null;
      if (id !== S.hover) { S.hover = id; markHover(); requestDraw(); }
    });
    $("#detailsBody").addEventListener("mouseleave", () => { if (S.hover) { S.hover = null; markHover(); requestDraw(); } });
    $("#detailsBody").addEventListener("toggle", ev => { if (ev.target.classList && ev.target.classList.contains("focus-list")) S.focusOpen = ev.target.open; }, true);
    $("#detailsBody").addEventListener("change", ev => {
      const v = ev.target.closest("[data-vis]");
      if (v) { setNodeOnMap(v.dataset.vis, v.checked); return; }
      if (ev.target.matches("[data-linkedonly]")) { setLinkedOnly(ev.target.dataset.linkedonly, ev.target.checked); return; }
      if (ev.target.matches("[data-modelonly]")) { S.modelColsVisibleOnly = ev.target.checked; store.set("modelColsVisibleOnly", ev.target.checked); renderDetails(); return; }
      const sv = ev.target.closest("[data-ddsecvis]");
      if (sv) setDataOnMap(S.ddSecIds.get(sv.dataset.ddsecvis) || [], sv.checked);
    });
    $("#dsBody").addEventListener("change", ev => {
      const v = ev.target.closest("[data-vis]");
      if (v) { setNodeOnMap(v.dataset.vis, v.checked); return; }
      const g = ev.target.closest("[data-dsgroup]");
      if (g) setDataOnMap((datasetView().groups.get(g.dataset.dsgroup) || []).map(n => n.id), g.checked);
    });
    $("#dsBody").onclick = ev => {
      if (ev.target.closest("input")) return;
      const b = ev.target.closest("[data-dsscope], [data-dsfilter], [data-dsall], [data-readall], [data-node]");
      if (!b) return;
      if (b.dataset.dsscope) { S.dsScope = b.dataset.dsscope; store.set("dsScope", S.dsScope); renderDatasets(); }
      else if (b.dataset.dsfilter) { S.dsFilter = b.dataset.dsfilter; renderDatasets(); }
      else if (b.dataset.dsall) setDataOnMap(datasetView().listed.map(n => n.id), b.dataset.dsall === "1");
      else if (b.dataset.readall) readAll([...S.nodes.values()].filter(n => n.kind === "item" && !n.external && n.type === b.dataset.readall && n.scannable).map(n => n.itemId));
      else if (b.dataset.node) reveal(b.dataset.node);
    };
    for (const b of document.querySelectorAll("[data-all]")) b.onclick = () => showAllItems(b.dataset.all === "1");
    $("#colsBody").onclick = ev => {
      const cb = ev.target.closest("[data-cols]");
      if (cb) { S.colTarget = cb.dataset.cols; renderColumns(); return; }
      const a = ev.target.closest("[data-cact]");
      if (!a) return;
      const n = S.colTarget && S.nodes.get(S.colTarget);
      if (a.dataset.cact === "copy") copyColumns();
      else if (a.dataset.cact === "refresh" && n) loadColumns(n, true);
    };
    $("#colsBody").addEventListener("input", ev => {
      if (ev.target.id !== "colFilter") return;
      const q = ev.target.value.trim().toLowerCase();
      for (const li of document.querySelectorAll("#colList li")) li.hidden = !!q && !li.textContent.toLowerCase().includes(q);
    });
    $("#detailsBody").onclick = ev => {
      if (ev.target.closest("input")) return;
      const th = ev.target.closest("[data-thread]");
      if (th) { setThreadDir(th.dataset.thread); return; }
      const cm = ev.target.closest("[data-colsmap]");
      if (cm) {
        const sc = cm.dataset.scope || "";
        const ids = sc.startsWith("model:") ? modelSourceTables(sc.slice(6))
          : sc.startsWith("lake:") ? lakeData(sc.slice(5)).filter(t => t.kind === "table" && V.vis.has(t.id)).map(t => t.id) : [S.sel];
        setColsOnMap(ids, cm.dataset.colsmap); return;
      }
      const lf = ev.target.closest("[data-lakefold]");
      if (lf) { setFolders(lf.dataset.id, lf.dataset.lakefold === "on"); return; }
      const mc = ev.target.closest("[data-mcols]");
      if (mc) { S.modelColsOpen.set(mc.dataset.mcols, mc.getAttribute("aria-expanded") !== "true"); renderDetails(); return; }
      const dd = ev.target.closest("[data-dd]");
      if (dd) {
        const k = dd.dataset.dd, lh = S.nodes.get(dd.dataset.lh);
        if (S.ddOpen.has(k)) S.ddOpen.delete(k);
        else {
          S.ddOpen.add(k);
          if (lh && lh.kind === "item" && !lh.external && lh.scannable && !S.scans.has(lh.itemId) && !S.busy.has(lh.itemId)) { S.quietReads.add(lh.itemId); enqueue(lh.itemId); }
        }
        renderDetails(); return;
      }
      const ds = ev.target.closest("[data-ddsec]");
      if (ds) { S.ddSec.set(ds.dataset.ddsec, ds.dataset.open !== "true"); renderDetails(); return; }
      const evb = ev.target.closest("[data-ev]");
      if (evb) { const box = document.getElementById(evb.dataset.ev); if (box) { box.hidden = !box.hidden; evb.setAttribute("aria-expanded", String(!box.hidden)); } return; }
      const a = ev.target.closest("[data-act]");
      if (a) {
        const act = a.dataset.act;
        if (act === "cll") showView("notebooks", {mode: "notebook", notebookId: a.dataset.item});
        else if (act === "cllds") showView("columns", {mode: "datasets", focus: a.dataset.id});
        else if (act === "rescan") enqueue(a.dataset.item, S.scans.has(a.dataset.item));
        else if (act === "readall") { readAll([...S.nodes.values()].filter(n => n.kind === "item" && !n.external && n.type === a.dataset.type && n.scannable).map(n => n.itemId)); renderDetails(); }
        else if (act === "readevery") { readAll([...S.nodes.values()].filter(n => n.kind === "item" && !n.external && n.scannable).map(n => n.itemId)); renderDetails(); }
        else if (act === "readgroup") readAll((S.nodes.get(a.dataset.id) || {members: []}).members.map(id => S.nodes.get(id)).filter(n => n && n.scannable).map(n => n.itemId));
        else if (act === "groupmap") toggleGroupOnMap(a.dataset.id);
        else if (act === "contents") setContents(a.dataset.id, !S.contents.has(a.dataset.id));
        else if (act === "columns") showColumns(a.dataset.id);
        else if (act === "focusnow") { if (S.focusMode) leaveFocus(); else enterFocus(); }
        else if (act === "hide") setNodeOnMap(a.dataset.id, false);
        else if (act === "show") { reveal(a.dataset.id); }
        else if (act === "zoomchain" && S.active) fit(true, S.active);
        else if (act === "zoomsel") fit(true, new Set(S.multi));
        else if (act === "onlysel") onlySelection();
        else if (act === "hidesel") { for (const id of S.multi) onMap(id, false); S.multi = new Set(); afterVisibility(); }
        else if (act === "clearsel") clearSelection();
        else if (act === "unload") unload([a.dataset.item]);
        else if (act === "refresh") refreshItems([a.dataset.item]);
        else if (act === "refreshgroup") refreshItems(readIds(((S.nodes.get(a.dataset.id) || {}).members || []).map(id => S.nodes.get(id))));
        else if (act === "reveal") revealLineage(a.dataset.id);
        else if (act === "learnlink") {
          const r = learnTableLink(($("#learnLink") || {}).value);
          S.learnError = r.error || ""; S.learnOpen = !!r.error;
          if (!r.error) toast(`Learned. Open in Fabric now opens the table itself, for every ${typeName(r.type).toLowerCase()}.`);
          renderDetails();
        }
        else if (act === "forgetlink") { delete S.tableLinks[a.dataset.type]; store.set("tableLinks", S.tableLinks); renderDetails(); }
        else if (act === "pin") pinHighlight(a.dataset.id);
        else if (act === "unpin") unpinHighlight();
        else if (act === "unloadgroup") unload(readIds(((S.nodes.get(a.dataset.id) || {}).members || []).map(id => S.nodes.get(id))));
        else if (act === "unloadall") unload([...S.scans.keys()]);
        else if (act === "unloadsel") unload(readIds([...S.multi].map(id => S.nodes.get(id))));
        else if (act === "readsel") readAll([...S.multi].map(id => S.nodes.get(id)).filter(n => n && n.kind === "item" && !n.external && n.scannable).map(n => n.itemId));
        return;
      }
      const r = ev.target.closest("[data-node]");
      if (r) reveal(r.dataset.node);
    };
    $("#titleblock").onclick = ev => { if (ev.target.closest('[data-act="stop"]')) stopReading(); };
    $("#search").oninput = runSearch;
    $("#search").onkeydown = ev => {
      const list = $("#searchList");
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault(); if (!searchHits.length) return;
        searchOn = (searchOn + (ev.key === "ArrowDown" ? 1 : -1) + searchHits.length) % searchHits.length;
        for (const b of list.querySelectorAll("button")) b.classList.toggle("on", +b.dataset.hit === searchOn);
      } else if (ev.key === "Enter") pickHit(Math.max(searchOn, 0));
      else if (ev.key === "Escape") { list.hidden = true; ev.target.blur(); }
    };
    $("#searchList").onclick = ev => { const b = ev.target.closest("[data-hit]"); if (b) pickHit(+b.dataset.hit); };
    $("#logToggle").onclick = () => {
      const body = $("#logBody"); body.hidden = !body.hidden; $("#logToggle").setAttribute("aria-expanded", String(!body.hidden));
      clearInterval(logTimer);
      if (!body.hidden) { renderLog(); refreshLog(); logTimer = setInterval(refreshLog, 2000); }
      requestAnimationFrame(resize);
    };
    $("#toggleLeft").onclick = () => { const off = document.body.classList.toggle("no-left"); $("#toggleLeft").setAttribute("aria-pressed", String(!off)); store.set("noLeft", off); requestAnimationFrame(resize); };
    $("#toggleRight").onclick = () => { const off = document.body.classList.toggle("no-right"); $("#toggleRight").setAttribute("aria-pressed", String(!off)); store.set("noRight", off); requestAnimationFrame(resize); };
    if (store.get("noLeft", false)) { document.body.classList.add("no-left"); $("#toggleLeft").setAttribute("aria-pressed", "false"); }
    if (store.get("noRight", false)) { document.body.classList.add("no-right"); $("#toggleRight").setAttribute("aria-pressed", "false"); }
    document.addEventListener("keydown", ev => {
      const typing = ev.target.closest("input, textarea, select"), ctrl = (ev.ctrlKey || ev.metaKey) && !ev.altKey, key = String(ev.key || "").toLowerCase();
      if (ctrl && key === "s") {                             // Save (Ctrl+Shift+S: under another name)
        ev.preventDefault();
        if (!$("#projPop").hidden) saveProject($("#projName").value);
        else if (currentProject() && !ev.shiftKey) saveProject(currentProject().name);
        else openProjPop();
        return;
      }
      if (ctrl && key === "o" && !ev.shiftKey) { ev.preventDefault(); showStart(); return; }
      if (currentView !== "map") {                                // another view has the keys
        if (ev.key === "Escape") closePops();
        if (!typing && !ev.ctrlKey && !ev.metaKey && !ev.altKey && views[currentView] && views[currentView].onKey(ev)) ev.preventDefault();
        return;
      }
      if (ev.key === "Escape") {
        closePops();
        if (S.ws && ["start", "error"].includes($("#empty").dataset.mode)) { hideStart(); return; }
        if (!typing) { if (S.sel || S.multi.size || S.selEdge) clearSelection(); else if (S.focusMode) leaveFocus(); else unpinHighlight(); }
        return;
      }
      if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.code === "Space" && (ev.target === canvas || ev.target === document.body)) {
        ev.preventDefault();
        if (!S.space) { S.space = true; canvas.classList.add("spacepan"); }
        return;
      }
      if (ev.key === "/") { ev.preventDefault(); $("#search").focus(); }
      else if (ev.key === "f" || ev.key === "F") fit();
    });
    const spaceUp = () => { S.space = false; canvas.classList.remove("spacepan"); };
    document.addEventListener("keyup", ev => { if (ev.code === "Space") spaceUp(); if (ev.key === "Shift") canvas.classList.remove("boxmode"); });
    document.addEventListener("keydown", ev => { if (ev.key === "Shift" && !ev.target.closest("input, textarea, select")) canvas.classList.add("boxmode"); });
    window.addEventListener("blur", () => { spaceUp(); canvas.classList.remove("boxmode"); });
    document.addEventListener("paste", ev => {
      if (ev.target.closest("input, textarea")) return;
      const text = (ev.clipboardData && ev.clipboardData.getData("text")) || "";
      if (openViewLink(text)) { ev.preventDefault(); return; }
      if (/\/groups\/|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(text)) { ev.preventDefault(); openLink(text, null); }
    });
    // a link to a view put in this tab's address bar: only the part after # changes, so the page stays
    window.addEventListener("hashchange", () => { if (S.hello.version) openViewLink(location.href); });
    // closing the window: a warning while something isn't saved, then the app hears this page is gone
    window.addEventListener("beforeunload", ev => { if (unsaved()) { ev.preventDefault(); ev.returnValue = ""; } });
    window.addEventListener("pagehide", () => {
      try { fetch("/api/bye", {method: "POST", keepalive: true, headers: {"X-Session": KEY, "X-Page": PAGE}}); } catch { /* closing anyway */ }
    });
    // in the app's own window: links open in your normal browser, and no browser menus or dropped files
    const external = ev => {
      if (!S.hello.desktop || (ev.type === "auxclick" && ev.button !== 1)) return;
      const a = ev.target.closest && ev.target.closest("a[href]");
      const href = a ? String(typeof a.href === "string" ? a.href : a.getAttribute("href") || "") : "";   // also a link in a drawing (SVG)
      if (!/^https?:/i.test(href)) return;
      try { if (new URL(href, location.href).origin === location.origin) return; } catch { return; }
      ev.preventDefault(); openExternal(href);
    };
    document.addEventListener("click", external, true);
    document.addEventListener("auxclick", external, true);
    document.addEventListener("contextmenu", ev => {
      if (!S.hello.desktop || ev.defaultPrevented || ev.target.closest("input, textarea, a[href]") || String(window.getSelection() || "").trim()) return;
      ev.preventDefault();
    });
    for (const t of ["dragover", "drop"]) window.addEventListener(t, ev => { if (S.hello.desktop && ev.dataTransfer && [...ev.dataTransfer.types].includes("Files")) ev.preventDefault(); });
    new ResizeObserver(resize).observe($("#stage"));
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", e => { if (!store.get("themeChosen", false)) applyTheme(e.matches ? "blueprint" : "sheet"); });
    $("#theme").addEventListener("click", () => store.set("themeChosen", true));
  }

  // the hint and the bars sit just under the map's toolbar, however many rows it wraps onto
  function trackToolbar() {
    const bar = $("#tools"), stage = $("#stage");
    if (!bar || !stage) return;
    const place = () => stage.style.setProperty("--below-tools", `${Math.round(bar.offsetTop + bar.offsetHeight + 6)}px`);
    place();
    if (window.ResizeObserver) new ResizeObserver(place).observe(bar);
  }
  function initResizer() {
    const r = $("#resizeLeft");
    if (!r) return;
    const set = w => document.documentElement.style.setProperty("--left-w", `${Math.round(w)}px`);
    const saved = store.get("leftW", 0);
    if (saved) set(saved);
    r.addEventListener("pointerdown", ev => {
      ev.preventDefault(); r.setPointerCapture(ev.pointerId); r.classList.add("on");
      const x0 = ev.clientX, w0 = $("#tree").getBoundingClientRect().width;
      const move = e => { const w = clamp(w0 + e.clientX - x0, 220, Math.max(240, Math.min(640, window.innerWidth - 520))); set(w); store.set("leftW", Math.round(w)); resize(); };
      const up = () => { r.classList.remove("on"); r.removeEventListener("pointermove", move); r.removeEventListener("pointerup", up); };
      r.addEventListener("pointermove", move); r.addEventListener("pointerup", up);
    });
    r.addEventListener("dblclick", () => { document.documentElement.style.removeProperty("--left-w"); store.set("leftW", 0); resize(); });
  }
  async function boot() {
    readColors();
    applyTheme(store.get("theme", matchMedia("(prefers-color-scheme: dark)").matches ? "blueprint" : "sheet"));
    bind(); useLayout(S.layout); buildLegend(); initResizer(); trackToolbar(); resize();
    if (!KEY) { showEmpty("nokey"); return; }
    try { S.hello = await api("/api/hello"); }
    catch (err) { showEmpty("error", err, "Fabric Explorer isn't answering"); return; }
    S.concurrency = S.hello.concurrency || 4;
    showAccount();
    document.body.classList.toggle("desktop", !!S.hello.desktop);
    updateProject(); setInterval(updateProject, 1500);
    const linked = (HASH.get("ws") || "").toLowerCase();       // a link to a workspace (and a view in it)
    if (linked) openOrOffer(linked, "", null).catch(err => showEmpty("error", err));
    else if (S.hello.workspaceId) openOrOffer(S.hello.workspaceId, S.hello.startItem || "", null).catch(err => showEmpty("error", err));
    else showEmpty("start");
    refreshLog();
  }
  window.fabricExplorer = {S, get V() { return V; }, host, registerView, showView, views, get view() { return currentView; }, saveProject, openProject, viewState, unsaved, showStart, learnTableLink, linkOf, colTargets, setLinkedOnly, refreshFocus, keepApart, refreshItems, setColsOnMap, modelUse, pinHighlight, unpinHighlight, revealLineage, unload, toggleOf, expandLake, collapseLake, enterFocus, leaveFocus, setThreadDir, select, selectMany, clearSelection, reveal, setFolders, cascadeLake, setNodeOnMap, openLink, fit, setContents, setDataOnMap, get LANES() { return LANES; }, setItemOnMap, setGroupOnMap, showAllItems, showColumns, setLeftTab,
    readType(type) { readAll([...S.nodes.values()].filter(n => n.kind === "item" && !n.external && n.type === type && n.scannable).map(n => n.itemId)); }, screenOf(id) { const n = S.nodes.get(id); return n ? {x: n.x * S.view.k + S.view.x, y: n.y * S.view.k + S.view.y} : null; }};
  boot();
})();
