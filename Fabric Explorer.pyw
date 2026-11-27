"""Fabric Explorer in its own window, without a console window.

Double-click this file, or make a desktop and Start-menu shortcut once with
    python run.py --shortcut
Closing the window stops the app. Messages go to %LOCALAPPDATA%\\FabricExplorer\\fabric-explorer.log.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    from fabric_explorer.__main__ import main
except Exception as e:  # noqa: BLE001 - there's no console to show this in
    import ctypes
    ctypes.windll.user32.MessageBoxW(None, f"Fabric Explorer couldn't start:\n\n{type(e).__name__}: {e}",
                                     "Fabric Explorer", 0x10)
    sys.exit(1)

sys.exit(main())
