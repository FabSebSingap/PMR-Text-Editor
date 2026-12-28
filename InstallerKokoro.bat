@echo off
setlocal
cd /d "%~dp0"
py -3.11 -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)"
if errorlevel 1 (
  echo Kokoro necessite Python 3.11.
  echo Installez Python 3.11, puis relancez ce fichier.
  pause
  exit /b 1
)
if not exist "%LOCALAPPDATA%\Plume" mkdir "%LOCALAPPDATA%\Plume"
if not exist "%LOCALAPPDATA%\Plume\kokoro-env\Scripts\python.exe" (
  echo Creation de l'environnement Python isole de Kokoro...
  py -3.11 -m venv "%LOCALAPPDATA%\Plume\kokoro-env"
  if errorlevel 1 (
    echo Impossible de creer l'environnement Python Kokoro.
    pause
    exit /b 1
  )
)
set "KOKORO_PYTHON=%LOCALAPPDATA%\Plume\kokoro-env\Scripts\python.exe"
echo Mise a jour de pip dans l'environnement Kokoro...
"%KOKORO_PYTHON%" -m pip install --upgrade pip
if errorlevel 1 (
  echo Impossible de mettre pip a jour. Verifiez votre connexion Internet.
  pause
  exit /b 1
)
echo Installation de Kokoro-82M...
"%KOKORO_PYTHON%" -m pip install -r requirements-kokoro.txt
if errorlevel 1 (
  echo Installation impossible. Consultez les erreurs affichees ci-dessus.
  pause
  exit /b 1
)
echo Verification du moteur et de eSpeak...
"%KOKORO_PYTHON%" -c "from kokoro import KModel, KPipeline; from misaki import espeak; import soundfile, torch; print('CUDA disponible :', torch.cuda.is_available())"
if errorlevel 1 (
  echo Kokoro ou une de ses dependances ne peut pas etre charge.
  echo Consultez les erreurs affichees ci-dessus.
  pause
  exit /b 1
)
echo Kokoro-82M est installe dans un environnement isole.
echo Le modele et la voix choisie seront telecharges au premier usage.
echo Relancez Plume pour actualiser son etat.
pause
