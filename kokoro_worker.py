import io
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


HOST = "127.0.0.1"
KOKORO_VOICES = {
    "af_heart": "a",
    "am_adam": "a",
    "bf_emma": "b",
    "bm_george": "b",
    "ef_dora": "e",
    "em_alex": "e",
    "ff_siwis": "f",
    "hf_alpha": "h",
    "hm_omega": "h",
    "if_sara": "i",
    "im_nicola": "i",
    "pf_dora": "p",
    "pm_alex": "p",
}
_model = None
_pipelines = {}
_engine_lock = threading.Lock()


class WorkerError(Exception):
    def __init__(self, message, status):
        super().__init__(message)
        self.status = status


def generate_audio(text, voice_id):
    global _model
    try:
        import soundfile as sf
        import torch
        from kokoro import KModel, KPipeline
    except ImportError as error:
        raise WorkerError(
            "Les dépendances Kokoro sont incomplètes. Relancez InstallerKokoro.bat. Détail : " + str(error),
            503,
        ) from error

    language_code = KOKORO_VOICES[voice_id]
    with _engine_lock:
        if _model is None:
            try:
                device = "cuda" if torch.cuda.is_available() else "cpu"
                _model = KModel().to(device).eval()
            except Exception as error:
                raise WorkerError(
                    "Impossible de charger Kokoro. Une connexion Internet est nécessaire au premier téléchargement du modèle. Détail : " + str(error),
                    503,
                ) from error
        if language_code not in _pipelines:
            try:
                _pipelines[language_code] = KPipeline(lang_code=language_code, model=_model)
            except Exception as error:
                raise WorkerError("Impossible d’initialiser la langue de cette voix Kokoro : " + str(error), 503) from error
        pipeline = _pipelines[language_code]
        try:
            with torch.inference_mode():
                audio_chunks = [
                    result.audio.detach().cpu()
                    for result in pipeline(text, voice=voice_id, speed=1, split_pattern=r"\n+")
                    if result.audio is not None
                ]
                if not audio_chunks:
                    raise ValueError("Le modèle n’a produit aucun audio.")
                samples = torch.cat(audio_chunks, dim=-1).reshape(-1).numpy()
        except Exception as error:
            raise WorkerError("Échec de la génération Kokoro : " + str(error), 502) from error

    output = io.BytesIO()
    try:
        sf.write(output, samples, 24000, format="WAV", subtype="PCM_16")
    except Exception as error:
        raise WorkerError("Impossible d’encoder l’audio Kokoro : " + str(error), 502) from error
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
            if not isinstance(text, str) or not text.strip() or len(text) > 5000:
                raise WorkerError("Le texte doit contenir de 1 à 5 000 caractères.", 400)
            if not isinstance(voice_id, str) or voice_id not in KOKORO_VOICES:
                raise WorkerError("Voix prédéfinie Kokoro inconnue.", 400)
            audio = generate_audio(text.strip(), voice_id)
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
            json_response(self, 502, {"error": "Échec de la synthèse Kokoro : " + str(error)})

    def log_message(self, format_string, *args):
        print("[%s] %s" % (self.log_date_time_string(), format_string % args), flush=True)


if __name__ == "__main__":
    server = ThreadingHTTPServer(
        (HOST, int(os.environ["PLUME_KOKORO_PORT"])),
        WorkerHandler,
    )
    server.daemon_threads = True
    server.serve_forever()
