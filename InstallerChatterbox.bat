@echo off
setlocal
cd /d "%~dp0"
py -3.11 -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)"
if errorlevel 1 (
  echo Chatterbox necessite Python 3.11.
  echo Installez Python 3.11, puis relancez ce fichier.
  pause
  exit /b 1
)
git --version >nul 2>&1
if errorlevel 1 (
  echo Chatterbox necessite Git for Windows pour installer une dependance officielle.
  echo Installez Git for Windows, puis relancez ce fichier.
  pause
  exit /b 1
)
if not exist "%LOCALAPPDATA%\Plume" mkdir "%LOCALAPPDATA%\Plume"
if not exist "%LOCALAPPDATA%\Plume\chatterbox-env\Scripts\python.exe" (
  echo Creation de l'environnement Python isole de Chatterbox...
  py -3.11 -m venv "%LOCALAPPDATA%\Plume\chatterbox-env"
  if errorlevel 1 (
    echo Impossible de creer l'environnement Python Chatterbox.
    pause
    exit /b 1
  )
)
set "CHATTERBOX_PYTHON=%LOCALAPPDATA%\Plume\chatterbox-env\Scripts\python.exe"
echo Mise a jour de pip dans l'environnement Chatterbox...
"%CHATTERBOX_PYTHON%" -m pip install --upgrade pip
if errorlevel 1 (
  echo Impossible de mettre pip a jour. Verifiez votre connexion Internet.
  pause
  exit /b 1
)
echo Installation de Chatterbox Turbo et Nano...
"%CHATTERBOX_PYTHON%" -m pip install -r requirements-chatterbox.txt
if errorlevel 1 (
  echo Installation impossible. Consultez les erreurs affichees ci-dessus.
  pause
  exit /b 1
)
echo Verification du moteur...
"%CHATTERBOX_PYTHON%" -c "from chatterbox.tts_turbo import ChatterboxTurboTTS; import torch; print('CUDA disponible :', torch.cuda.is_available())"
if errorlevel 1 (
  echo Chatterbox ou une de ses dependances ne peut pas etre charge.
  echo Consultez les erreurs affichees ci-dessus.
  pause
  exit /b 1
)
echo Chatterbox Turbo et Nano sont installes dans un environnement isole.
echo Le modele anglais sera telecharge au premier usage.
echo Relancez Plume pour actualiser son etat, puis selectionnez un modele Chatterbox.
pause
