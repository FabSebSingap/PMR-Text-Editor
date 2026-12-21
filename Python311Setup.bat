@echo off
setlocal
cd /d "%~dp0"
where winget >nul 2>nul
if errorlevel 1 (
  echo WinGet est introuvable. Installez Python 3.11 manuellement depuis python.org.
  pause
  exit /b 1
)
echo Installation de Python 3.11 avec WinGet...
winget install --id Python.Python.3.11 -e --accept-source-agreements --accept-package-agreements
if errorlevel 1 (
  echo Installation de Python impossible. Consultez le message WinGet ci-dessus.
  pause
  exit /b 1
)
echo.
echo Version Python 3.11 detectee :
py -3.11 --version
py -3.11 -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)"
if errorlevel 1 (
  echo Python a ete installe, mais le lanceur ne le detecte pas encore.
  echo Fermez cette fenetre, ouvrez-en une nouvelle, puis relancez ce fichier.
  pause
  exit /b 1
)
echo Python 3.11 est pret.
pause
