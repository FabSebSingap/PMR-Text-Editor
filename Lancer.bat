@echo off
setlocal
cd /d "%~dp0"
py -3.11 -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)"
if errorlevel 1 (
  echo Python 3.11 est requis. Lancez Python311Setup.bat.
  pause
  exit /b 1
)
py -3.11 app.py
if errorlevel 1 pause
