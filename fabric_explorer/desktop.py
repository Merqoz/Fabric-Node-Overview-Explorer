"""Fabric Explorer as a desktop app: a window of its own, and closing the window stops the app.

The page opens in Microsoft Edge (or Google Chrome) in app mode: a window without tabs or an
address bar, with its own button in the taskbar. It runs with a browser profile of its own
(%LOCALAPPDATA%\\FabricExplorer\\window), so it doesn't touch your normal browser, and that
profile remembers the window's size and place. Links to Fabric open in your normal browser,
where you're signed in. Without Edge or Chrome the page opens in a normal browser tab.

Started without a console (Fabric Explorer.pyw, or the shortcut `python run.py --shortcut` makes),
messages go to %LOCALAPPDATA%\\FabricExplorer\\fabric-explorer.log, and a problem that stops the
start is shown in a message box.
"""
from __future__ import annotations

import os
import shutil
import struct
import subprocess
import sys
import time
import webbrowser
import zlib
from pathlib import Path
from typing import Optional

TITLE = "Fabric Explorer"
DATA_DIR = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "FabricExplorer"
PROFILE = DATA_DIR / "window"
LOG_FILE = DATA_DIR / "fabric-explorer.log"
APP_DIR = Path(__file__).resolve().parent.parent
LAUNCHER = APP_DIR / "Fabric Explorer.pyw"


# ---------------------------------------------------------------- the window
def find_browser() -> Optional[str]:
    """Microsoft Edge or Google Chrome: they can show a page as an app window."""
    for parts in (("Microsoft", "Edge", "Application", "msedge.exe"), ("Google", "Chrome", "Application", "chrome.exe")):
        for root in (os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")):
            if root and Path(root, *parts).is_file():
                return str(Path(root, *parts))
    for name in ("msedge", "chrome", "microsoft-edge", "google-chrome", "chromium"):
        if shutil.which(name):
            return shutil.which(name)
    return None


def window_args(exe: str, url: str, profile: Path = PROFILE, size=(1400, 900), first_run: bool = False) -> list:
    # --disable-sync: Edge would otherwise sign the new profile in with your Windows work account and
    # announce that it now syncs it (there's nothing of yours in this profile to sync)
    args = [exe, f"--app={url}", f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check",
            "--disable-sync"]
    if first_run:                    # later starts open the window where it was left
        args.append(f"--window-size={size[0]},{size[1]}")
    return args


def open_app_window(url: str, size=(1400, 900), profile: Path = PROFILE):
    """Show the page in an app window. The browser process, or None when it opened in a normal tab."""
    exe = find_browser()
    if exe:
        first_run = not profile.exists()
        try:
            profile.mkdir(parents=True, exist_ok=True)
            return subprocess.Popen(window_args(exe, url, profile, size, first_run), stdin=subprocess.DEVNULL,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError as e:
            print(f"The app window couldn't be opened ({e}); using a browser tab instead.")
    webbrowser.open(url)             # no Edge or Chrome: a normal browser tab
    return None


def run_until_closed(pages, proc, url: str, grace: float = 8.0, handoff: float = 5.0, connect: float = 60.0,
                     poll: float = 0.5, clock=time.monotonic, sleep=time.sleep) -> str:
    """Wait while the app's window is open; returns why it stopped waiting.

    The window is closed when every page that was open has said bye and none came back within
    `grace` seconds (a reload comes back at once), or when the browser process ends. A process
    that ends before the page shows up, or within `handoff` seconds, passed the window on to an
    Edge already running with this profile (the app started twice); then only the page counts.
    If no page shows up within `connect` seconds, it's opened in a normal browser tab instead.
    """
    t0, fell_back = clock(), False
    while True:
        if pages.ever and pages.closed_for() >= grace:
            return "the window was closed"
        if proc is not None and proc.poll() is not None:
            if pages.ever and clock() - t0 >= handoff:
                return "the browser window was closed"
            proc = None
        if not pages.ever and clock() - t0 >= connect:
            if fell_back:
                return "no window opened"
            print("The app window didn't open; opening the page in your browser instead.")
            webbrowser.open(url)
            fell_back, t0 = True, clock()
        sleep(poll)


# ---------------------------------------------------------------- without a console
def log_to_file() -> Path:
    """Started with pythonw there's no console: keep the app's messages in a log file instead."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    big = LOG_FILE.is_file() and LOG_FILE.stat().st_size > 1_000_000
    f = open(LOG_FILE, "w" if big else "a", encoding="utf-8", buffering=1)  # noqa: SIM115 - open for the whole run
    sys.stdout = sys.stderr = f
    print(f"\n---- {time.strftime('%Y-%m-%d %H:%M:%S')} Fabric Explorer")
    return LOG_FILE


def message_box(text: str, error: bool = True) -> None:
    """A Windows message box, for when there's no console to print to."""
    if os.name != "nt":
        return
    try:
        import ctypes
        flags = (0x10 if error else 0x40) | 0x10000 | 0x40000      # error / information, to the front, on top
        ctypes.windll.user32.MessageBoxW(None, str(text), TITLE, flags)
    except Exception:  # noqa: BLE001 - nowhere else to show it
        pass


def show_folder(path) -> None:
    """Open a folder in Explorer (Finder, or the file manager)."""
    path = Path(path)
    path.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        os.startfile(str(path))  # noqa: S606 - a folder of ours
    else:
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(path)])


# ---------------------------------------------------------------- shortcuts and the icon
def make_shortcuts(folders=None) -> list:
    """"Fabric Explorer" on the desktop and in the Start menu (or in these folders): no console
    window, the app's icon. Returns the shortcuts made."""
    if os.name != "nt":
        raise RuntimeError("Shortcuts are made on Windows only.")
    exe = Path(sys.executable)
    target = exe.with_name("pythonw.exe") if exe.with_name("pythonw.exe").is_file() else exe
    args = f'"{LAUNCHER}"' if LAUNCHER.is_file() else "-m fabric_explorer"
    icon = write_icon(DATA_DIR / "fabric-explorer.ico")

    def q(v) -> str:
        return "'" + str(v).replace("'", "''") + "'"
    dirs = "@(" + ", ".join(q(f) for f in folders) + ")" if folders else \
        "@([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))"
    script = (
        "$ErrorActionPreference = 'Stop'; $shell = New-Object -ComObject WScript.Shell; "
        f"foreach ($dir in {dirs}) {{ "
        "$path = Join-Path $dir 'Fabric Explorer.lnk'; $s = $shell.CreateShortcut($path); "
        f"$s.TargetPath = {q(target)}; $s.Arguments = {q(args)}; $s.WorkingDirectory = {q(APP_DIR)}; "
        f"$s.IconLocation = {q(str(icon) + ',0')}; $s.Description = {q('Explore a Microsoft Fabric workspace as a map')}; "
        "$s.Save(); $path }")
    out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
                         capture_output=True, text=True, timeout=120,
                         creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if out.returncode != 0:
        raise RuntimeError((out.stderr or out.stdout or "PowerShell couldn't make them.").strip()[:600])
    return [line.strip() for line in out.stdout.splitlines() if line.strip()]


_INK, _PAPER, _PIPE = (0x17, 0x21, 0x2B), (0xEF, 0xF3, 0xF1), (0xFF, 0xA2, 0x4C)


def _colour(x: float, y: float):
    """The drawing in web/favicon.svg (a vessel between two pipes, on a 32 x 32 grid) at one point."""
    cx, cy = min(max(x, 6.0), 26.0), min(max(y, 6.0), 26.0)
    if (x - cx) ** 2 + (y - cy) ** 2 > 36:                          # outside the rounded square
        return None
    if 15 <= y <= 17 and (2 <= x <= 5 or 27 <= x <= 30):
        return _PIPE
    dx = x - min(max(x, 11.0), 21.0)
    ring = abs(((dx * dx + (y - 16) ** 2) ** 0.5) - 6) <= 1         # the vessel's outline
    if ring or (10 <= y <= 22 and (abs(x - 10.5) <= 0.7 or abs(x - 21.5) <= 0.7)):
        return _PAPER
    return _INK


def icon_png(size: int) -> bytes:
    """The app's icon as a PNG of size x size pixels."""
    ss = 4 if size <= 64 else 2
    offs = [(i + 0.5) / ss for i in range(ss)]
    unit, half = 32 / size, (size + 1) // 2
    px_rows = []
    for py in range(half):                                          # the drawing is symmetric both ways
        row = []
        for px in range(half):
            r = g = b = n = 0
            for oy in offs:
                for ox in offs:
                    c = _colour((px + ox) * unit, (py + oy) * unit)
                    if c:
                        r, g, b, n = r + c[0], g + c[1], b + c[2], n + 1
            row.append(bytes((round(r / n), round(g / n), round(b / n), round(255 * n / ss / ss))) if n else bytes(4))
        full = row + row[:size - half][::-1]
        px_rows.append(b"".join(full))
    rows = px_rows + px_rows[:size - half][::-1]
    raw = b"".join(b"\x00" + r for r in rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def write_icon(path: Path, sizes=(16, 24, 32, 48, 256)) -> Path:
    """The app's icon as a Windows .ico file (for the shortcuts)."""
    images = [icon_png(s) for s in sizes]
    entries, data, offset = b"", b"", 6 + 16 * len(images)
    for s, img in zip(sizes, images):
        entries += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(img), offset + len(data))
        data += img
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack("<HHH", 0, 1, len(images)) + entries + data)
    return path
