@echo off
setlocal
cd /d "%~dp0"
py -3.11 -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)"
if errorlevel 1 (
  echo Plume necessite Python 3.10 ou plus recent.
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
echo Verification de Qwen3-TTS...
py -3.11 -c "from qwen_tts import Qwen3TTSModel; import soundfile, torch"
if errorlevel 1 (
  echo.
  echo Qwen3-TTS ou une de ses dependances ne peut pas etre charge.
  echo Consultez les erreurs affichees ci-dessus.
  pause
  exit /b 1
)
echo.
echo Les dependances sont installees et Qwen3-TTS peut etre charge.
echo Ses poids seront telecharges au premier usage.
echo Lancez maintenant Lancer.bat.
pause
