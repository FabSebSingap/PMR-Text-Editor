@echo off
setlocal
cd /d "%~dp0"
py -3.11 -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)"
if errorlevel 1 (
  echo Plume necessite Python 3.11.
  echo Lancez Python311Setup.bat, puis relancez ce fichier.
  pause
  exit /b 1
)
echo Mise a jour de pip...
py -3.11 -m pip install --upgrade pip
if errorlevel 1 (
  echo.
  echo Impossible de mettre pip a jour. Verifiez votre connexion Internet.
  pause
  exit /b 1
)
echo.
echo Installation des dependances de Plume...
py -3.11 -m pip install -r requirements.txt
if errorlevel 1 (
  echo.
  echo Installation impossible. Consultez les erreurs affichees ci-dessus.
  pause
  exit /b 1
)
echo.
echo Verification des moteurs vocaux...
py -3.11 -c "from pocket_tts import TTSModel; from qwen_tts import Qwen3TTSModel; import soundfile, torch"
if errorlevel 1 (
  echo.
  echo Pocket TTS, Qwen3-TTS ou une de leurs dependances ne peut pas etre charge.
  echo Consultez les erreurs affichees ci-dessus.
  pause
  exit /b 1
)
echo.
echo Les dependances Pocket TTS et Qwen3-TTS sont installees.
echo Le modele choisi sera telecharge au premier usage.
echo Lancez maintenant Lancer.bat.
pause
