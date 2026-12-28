import io
import json
import os
import re
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


HOST = "127.0.0.1"
_engine = None
_loaded_model = None
_engine_lock = threading.Lock()


class WorkerError(Exception):
    def __init__(self, message, status):
        super().__init__(message)
        self.status = status


def generate_audio(text, voice_id, model):
    global _engine, _loaded_model
    try:
        import torch
        from chatterbox.tts_turbo import ChatterboxTurboTTS
    except ImportError as error:
        raise WorkerError(
            "Les dépendances Chatterbox sont incomplètes. Relancez InstallerChatterbox.bat. Détail : " + str(error),
            503,
        ) from error

    audio_path = Path(os.environ["PLUME_VOICE_DIR"]) / (voice_id + ".wav")
    try:
        with wave.open(str(audio_path), "rb") as reference:
            sample_rate = reference.getframerate()
            if sample_rate <= 0:
                raise wave.Error("Fréquence d’échantillonnage invalide.")
            duration = reference.getnframes() / sample_rate
    except (OSError, EOFError, wave.Error) as error:
        raise WorkerError("L’échantillon de cette voix n’est pas un fichier WAV valide : " + str(error), 400) from error
    if duration <= 5:
        raise WorkerError("Chatterbox exige un échantillon de voix de plus de 5 secondes.", 400)

    with _engine_lock:
        if _engine is None or _loaded_model != model:
            if _engine is not None:
                _engine = None
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            device = "cuda" if torch.cuda.is_available() else "cpu"
            try:
                _engine = ChatterboxTurboTTS.from_pretrained(device=device, nano=model == "nano")
            except Exception as error:
                raise WorkerError(
                    "Impossible de charger Chatterbox. Une connexion Internet est nécessaire au premier téléchargement du modèle. Détail : " + str(error),
                    503,
                ) from error
            _loaded_model = model
        try:
            with torch.inference_mode():
                samples = _engine.generate(text, audio_prompt_path=str(audio_path))
            sample_rate = _engine.sr
        except Exception as error:
            raise WorkerError("Échec de la génération Chatterbox : " + str(error), 502) from error

    if samples.numel() == 0:
        raise WorkerError("Chatterbox n’a produit aucun audio.", 502)
    pcm_samples = samples.detach().cpu().reshape(-1).clamp(-1, 1).mul(32767).to(torch.int16).numpy()
    output = io.BytesIO()
    with wave.open(output, "wb") as wav_file:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(sample_rate)
        wav_file.writeframes(pcm_samples.tobytes())
    return output.getvalue()


def json_response(handler, status, value):
    body = json.dumps(value, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


class WorkerHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/health":
            self.send_error(404)
            return
        json_response(self, 200, {"status": "ready"})

    def do_POST(self):
        if self.path != "/speak":
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 2_000_000:
                raise WorkerError("La requête vocale est vide ou trop volumineuse.", 400)
            request = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(request, dict):
                raise WorkerError("Requête vocale invalide.", 400)
            text = request.get("text")
            voice_id = request.get("voice_id")
            model = request.get("model")
            if not isinstance(text, str) or not text.strip() or len(text) > 5000:
                raise WorkerError("Le texte doit contenir de 1 à 5 000 caractères.", 400)
            if not isinstance(voice_id, str) or not re.fullmatch(r"[a-f0-9]{32}", voice_id):
                raise WorkerError("Identifiant de voix invalide.", 400)
            if not isinstance(model, str) or model not in {"turbo", "nano"}:
                raise WorkerError("Modèle Chatterbox inconnu.", 400)
            audio = generate_audio(text.strip(), voice_id, model)
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(audio)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(audio)
        except WorkerError as error:
            json_response(self, error.status, {"error": str(error)})
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as error:
            json_response(self, 400, {"error": str(error) or "Requête vocale invalide."})
        except Exception as error:
            json_response(self, 502, {"error": "Échec de la synthèse Chatterbox : " + str(error)})

    def log_message(self, format_string, *args):
        print("[%s] %s" % (self.log_date_time_string(), format_string % args), flush=True)


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, int(os.environ["PLUME_CHATTERBOX_PORT"])), WorkerHandler)
    server.daemon_threads = True
    server.serve_forever()
