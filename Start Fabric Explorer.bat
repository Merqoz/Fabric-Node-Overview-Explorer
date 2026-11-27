@echo off
rem Starts Fabric Explorer in its own window, without a console; closing the window stops it.
rem Options are passed on, e.g. --demo. Without pythonw it runs in this console instead.
cd /d "%~dp0"
where pythonw >nul 2>nul
if not errorlevel 1 (
  start "" pythonw "%~dp0Fabric Explorer.pyw" %*
  exit /b 0
)
python run.py %*
if errorlevel 1 pause