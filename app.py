import json
import io
import mimetypes
import os
import re
import tempfile
import threading
import urllib.error
import urllib.request
import wave
import webbrowser
import uuid
from email.parser import BytesParser
from email.policy import default
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = int(os.environ.get("TEXTEDITOR_PORT", "8765"))
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen2.5-coder:7b")
WHISPER_MODEL = os.environ.get("TEXTEDITOR_WHISPER_MODEL", "base")
VOICE_DIR = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "Plume" / "voices"
_whisper_engine = None
_whisper_lock = threading.Lock()
_pocket_tts_engine = None
_qwen_tts_engine = None
_tts_lock = threading.Lock()
_pocket_tts_voice_states = {}
_qwen_tts_voice_prompts = {}


class WordContentParser(HTMLParser):
    def __init__(self, document):
        super().__init__(convert_charrefs=True)
        self.document = document
        self.paragraph = None
        self.list_stack = []
        self.formatting = {"bold": 0, "italic": 0, "underline": 0}
        self.blockquote_depth = 0

    def start_paragraph(self, style=None, attrs=None):
        from docx.shared import Pt
        from docx.enum.text import WD_ALIGN_PARAGRAPH

        self.paragraph = self.document.add_paragraph(style=style)
        inline_style = dict(attrs or []).get("style", "").lower()
        alignments = {
            "center": WD_ALIGN_PARAGRAPH.CENTER,
            "right": WD_ALIGN_PARAGRAPH.RIGHT,
            "justify": WD_ALIGN_PARAGRAPH.JUSTIFY,
        }
        for alignment, value in alignments.items():
            if "text-align: " + alignment in inline_style:
                self.paragraph.alignment = value
                break
        if self.blockquote_depth:
            self.paragraph.paragraph_format.left_indent = Pt(18)

    def handle_starttag(self, tag, attrs):
        if tag in ("ul", "ol"):
            self.list_stack.append(tag)
        elif tag in ("p", "h1", "h2", "h3"):
            styles = {"h1": "Heading 1", "h2": "Heading 2", "h3": "Heading 3"}
            self.start_paragraph(styles.get(tag), attrs)
        elif tag == "li":
            list_type = self.list_stack[-1] if self.list_stack else "ul"
            self.start_paragraph("List Number" if list_type == "ol" else "List Bullet", attrs)
        elif tag == "blockquote":
            self.blockquote_depth += 1
            self.start_paragraph(attrs=attrs)
        elif tag in ("b", "strong"):
            self.formatting["bold"] += 1
        elif tag in ("i", "em"):
            self.formatting["italic"] += 1
        elif tag == "u":
            self.formatting["underline"] += 1
        elif tag == "br":
            self.ensure_paragraph().add_run().add_break()
        elif tag == "img":
            alt = dict(attrs).get("alt", "")
            if alt:
                self.add_text(alt)

    def handle_endtag(self, tag):
        if tag in ("ul", "ol"):
            if self.list_stack:
                self.list_stack.pop()
        elif tag in ("p", "h1", "h2", "h3", "li"):
            self.paragraph = None
        elif tag == "blockquote":
            self.paragraph = None
            self.blockquote_depth = max(0, self.blockquote_depth - 1)
        elif tag in ("b", "strong"):
            self.formatting["bold"] = max(0, self.formatting["bold"] - 1)
        elif tag in ("i", "em"):
            self.formatting["italic"] = max(0, self.formatting["italic"] - 1)
        elif tag == "u":
            self.formatting["underline"] = max(0, self.formatting["underline"] - 1)

    def ensure_paragraph(self):
        if self.paragraph is None:
            self.start_paragraph()
        return self.paragraph

    def add_text(self, text):
        paragraph = self.ensure_paragraph()
        run = paragraph.add_run(text)
        run.bold = bool(self.formatting["bold"])
        run.italic = bool(self.formatting["italic"])
        run.underline = bool(self.formatting["underline"])

    def handle_data(self, data):
        if data.strip() or self.paragraph is not None:
            self.add_text(data)


def create_word_document(title, content_html):
    from docx import Document

    document = Document()
    document.core_properties.title = title
    parser = WordContentParser(document)
    parser.feed(content_html)
    output = io.BytesIO()
    document.save(output)
    return output.getvalue()


def json_response(handler, status, value):
    body = json.dumps(value, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    handler.wfile.write(body)


def has_same_origin(handler):
    return handler.headers.get("Origin") == "http://" + handler.headers.get("Host", "")


def voice_profile_path(voice_id):
    if not isinstance(voice_id, str) or not re.fullmatch(r"[a-f0-9]{32}", voice_id):
        return None
    return VOICE_DIR / (voice_id + ".json")


def read_multipart(handler, length):
    content_type = handler.headers.get("Content-Type", "")
    raw = b"Content-Type: " + content_type.encode("ascii") + b"\r\nMIME-Version: 1.0\r\n\r\n"
    return BytesParser(policy=default).parsebytes(raw + handler.rfile.read(length))


class EditorHandler(BaseHTTPRequestHandler):
    server_version = "Plume/1.0"

    def do_GET(self):
        if self.path == "/api/status":
            self.get_status()
            return
        if self.path == "/api/voices":
            self.list_voices()
            return
        names = {"/": "index.html", "/app.css": "app.css", "/app.js": "app.js"}
        filename = names.get(self.path)
        if filename is None:
            self.send_error(404)
            return
        path = ROOT / filename
        body = path.read_bytes()
        content_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
        if filename.endswith((".html", ".css", ".js")):
            content_type += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path == "/api/improve":
            self.improve_text()
        elif self.path == "/api/transcribe":
            self.transcribe_audio()
        elif self.path == "/api/export/docx":
            self.export_docx()
        elif self.path == "/api/voices":
            self.save_voice()
        elif self.path == "/api/speak":
            self.speak_document()
        elif self.path == "/api/quit":
            self.quit_application()
        else:
            self.send_error(404)

    def do_DELETE(self):
        if self.path.startswith("/api/voices/"):
            self.delete_voice(self.path[len("/api/voices/"):])
        else:
            self.send_error(404)

    def list_voices(self):
        try:
            if not VOICE_DIR.exists():
                json_response(self, 200, {"voices": []})
                return
            voices = []
            for profile_file in VOICE_DIR.glob("*.json"):
                profile = json.loads(profile_file.read_text(encoding="utf-8"))
                if isinstance(profile, dict) and isinstance(profile.get("id"), str) and isinstance(profile.get("name"), str):
                    voices.append({"id": profile["id"], "name": profile["name"]})
            voices.sort(key=lambda voice: voice["name"].casefold())
            json_response(self, 200, {"voices": voices})
        except (OSError, ValueError) as error:
            json_response(self, 500, {"error": "Impossible de lire les voix enregistrées : " + str(error)})

    def save_voice(self):
        if not has_same_origin(self):
            json_response(self, 403, {"error": "Origine de requête invalide."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > 15_000_000:
                json_response(self, 400, {"error": "Échantillon audio vide ou supérieur à 15 Mo."})
                return
            message = read_multipart(self, length)
            fields = {}
            audio_data = None
            for part in message.iter_parts():
                field_name = part.get_param("name", header="content-disposition")
                payload = part.get_payload(decode=True) or b""
                if field_name == "audio":
                    audio_data = payload
                elif field_name:
                    fields[field_name] = payload.decode("utf-8")
            name = fields.get("name", "").strip()
            transcript = fields.get("transcript", "").strip()
            if fields.get("consent") != "true":
                json_response(self, 400, {"error": "Confirmez le consentement explicite de la personne enregistrée."})
                return
            if not name or len(name) > 50:
                json_response(self, 400, {"error": "Le nom de la voix doit contenir de 1 à 50 caractères."})
                return
            if len(transcript) > 500:
                json_response(self, 400, {"error": "Le texte de l’échantillon ne peut pas dépasser 500 caractères."})
                return
            if not audio_data or len(audio_data) <= 44 or not audio_data.startswith(b"RIFF") or audio_data[8:12] != b"WAVE":
                json_response(self, 400, {"error": "L’échantillon doit être un fichier WAV valide."})
                return
            VOICE_DIR.mkdir(parents=True, exist_ok=True)
            voice_id = uuid.uuid4().hex
            audio_path = VOICE_DIR / (voice_id + ".wav")
            profile_path = VOICE_DIR / (voice_id + ".json")
            profile = {"id": voice_id, "name": name, "transcript": transcript}
            audio_path.write_bytes(audio_data)
            try:
                profile_path.write_text(json.dumps(profile, ensure_ascii=False), encoding="utf-8")
            except OSError:
                audio_path.unlink(missing_ok=True)
                raise
            json_response(self, 201, {"id": voice_id, "name": name})
        except (OSError, UnicodeDecodeError, ValueError) as error:
            json_response(self, 500, {"error": "Impossible d’enregistrer cette voix : " + str(error)})

    def delete_voice(self, voice_id):
        if not has_same_origin(self):
            json_response(self, 403, {"error": "Origine de requête invalide."})
            return
        profile_path = voice_profile_path(voice_id)
        if profile_path is None:
            json_response(self, 400, {"error": "Identifiant de voix invalide."})
            return
        audio_path = VOICE_DIR / (voice_id + ".wav")
        try:
            if not profile_path.exists():
                json_response(self, 404, {"error": "Cette voix n’existe pas."})
                return
            profile_path.unlink()
            if audio_path.exists():
                audio_path.unlink()
            with _tts_lock:
                _pocket_tts_voice_states.pop(voice_id, None)
                _qwen_tts_voice_prompts.pop(voice_id, None)
            json_response(self, 200, {"deleted": True})
        except OSError as error:
            json_response(self, 500, {"error": "Impossible de supprimer cette voix : " + str(error)})

    def speak_document(self):
        if not has_same_origin(self):
            json_response(self, 403, {"error": "Origine de requête invalide."})
            return
        try:
            request = self.read_json()
            if not isinstance(request, dict):
                json_response(self, 400, {"error": "Requête vocale invalide."})
                return
            text = request.get("text", "")
            voice_id = request.get("voice_id", "")
            tts_model = request.get("tts_model", "pocket")
            if not isinstance(text, str) or not isinstance(voice_id, str) or not isinstance(tts_model, str):
                json_response(self, 400, {"error": "Texte, voix ou modèle vocal invalide."})
                return
            if tts_model not in {"pocket", "qwen"}:
                json_response(self, 400, {"error": "Modèle vocal inconnu."})
                return
            text = text.strip()
            profile_path = voice_profile_path(voice_id)
            if not text:
                json_response(self, 400, {"error": "Le document ne contient aucun texte à lire."})
                return
            if len(text) > 5000:
                json_response(self, 400, {"error": "La lecture est limitée à 5 000 caractères par demande."})
                return
            if profile_path is None or not profile_path.exists():
                json_response(self, 404, {"error": "Sélectionnez une voix enregistrée dans Plume."})
                return
            profile = json.loads(profile_path.read_text(encoding="utf-8"))
            if not isinstance(profile, dict):
                json_response(self, 500, {"error": "Le profil vocal est invalide."})
                return
            audio_path = VOICE_DIR / (voice_id + ".wav")
            if not audio_path.exists():
                json_response(self, 404, {"error": "L’échantillon de cette voix est introuvable."})
                return
            with _tts_lock:
                global _pocket_tts_engine, _qwen_tts_engine
                if tts_model == "pocket":
                    try:
                        from pocket_tts import TTSModel
                    except ImportError as error:
                        json_response(self, 503, {"error": "Pocket TTS n’est pas installé. Lancez InstallerPlume.bat puis redémarrez Plume. Détail : " + str(error)})
                        return
                    if _pocket_tts_engine is None:
                        try:
                            engine = TTSModel.load_model(language="french", quantize=True)
                        except Exception as error:
                            json_response(self, 503, {
                                "error": "Impossible de charger Pocket TTS. Au premier lancement, une connexion Internet est nécessaire pour télécharger le modèle. Pour cloner une voix, acceptez aussi les conditions du modèle kyutai/pocket-tts sur Hugging Face et connectez votre compte avec « hf auth login ». Détail : " + str(error)
                            })
                            return
                        if not engine.has_voice_cloning:
                            json_response(self, 503, {
                                "error": "Pocket TTS a chargé le modèle sans clonage vocal. Acceptez les conditions du modèle kyutai/pocket-tts sur Hugging Face, puis connectez votre compte avec « hf auth login »."
                            })
                            return
                        _pocket_tts_engine = engine
                    if voice_id not in _pocket_tts_voice_states:
                        _pocket_tts_voice_states[voice_id] = _pocket_tts_engine.get_state_for_audio_prompt(str(audio_path))
                    audio_tensor = _pocket_tts_engine.generate_audio(_pocket_tts_voice_states[voice_id], text)
                    if audio_tensor.numel() == 0:
                        raise ValueError("Le moteur vocal n’a produit aucun audio.")
                    samples = audio_tensor.detach().cpu().clamp(-1, 1).mul(32767).short().numpy()
                    output = io.BytesIO()
                    with wave.open(output, "wb") as wav_file:
                        wav_file.setnchannels(1)
                        wav_file.setsampwidth(2)
                        wav_file.setframerate(_pocket_tts_engine.sample_rate)
                        wav_file.writeframes(samples.tobytes())
                    audio = output.getvalue()
                else:
                    transcript = profile.get("transcript")
                    if not isinstance(transcript, str) or not transcript.strip():
                        json_response(self, 400, {
                            "error": "Cette voix n’a pas de transcription, requise par Qwen3-TTS. Réenregistrez-la en lisant le texte de l’échantillon exactement."
                        })
                        return
                    try:
                        import soundfile as sf
                        import torch
                        from qwen_tts import Qwen3TTSModel
                    except ImportError as error:
                        json_response(self, 503, {"error": "Qwen3-TTS n’est pas installé. Lancez InstallerPlume.bat puis redémarrez Plume. Détail : " + str(error)})
                        return
                    if _qwen_tts_engine is None:
                        try:
                            device = "cuda:0" if torch.cuda.is_available() else "cpu"
                            dtype = (
                                torch.bfloat16 if device != "cpu" and torch.cuda.is_bf16_supported()
                                else torch.float16 if device != "cpu"
                                else torch.float32
                            )
                            _qwen_tts_engine = Qwen3TTSModel.from_pretrained(
                                "Qwen/Qwen3-TTS-12Hz-0.6B-Base",
                                device_map=device,
                                dtype=dtype,
                            )
                        except Exception as error:
                            json_response(self, 503, {
                                "error": "Impossible de charger Qwen3-TTS. Une connexion Internet est nécessaire au premier téléchargement du modèle. Détail : " + str(error)
                            })
                            return
                    if voice_id not in _qwen_tts_voice_prompts:
                        _qwen_tts_voice_prompts[voice_id] = _qwen_tts_engine.create_voice_clone_prompt(
                            ref_audio=str(audio_path),
                            ref_text=transcript,
                        )
                    wavs, sample_rate = _qwen_tts_engine.generate_voice_clone(
                        text=text,
                        language="French",
                        voice_clone_prompt=_qwen_tts_voice_prompts[voice_id],
                    )
                    if not wavs:
                        raise ValueError("Le moteur vocal n’a produit aucun audio.")
                    output = io.BytesIO()
                    sf.write(output, wavs[0], sample_rate, format="WAV")
                    audio = output.getvalue()
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(len(audio)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(audio)
        except (ValueError, KeyError, json.JSONDecodeError) as error:
            json_response(self, 400, {"error": str(error) or "Requête invalide."})
        except Exception as error:
            json_response(self, 500, {"error": "Échec de la synthèse vocale locale : " + str(error)})

    def quit_application(self):
        if not has_same_origin(self):
            json_response(self, 403, {"error": "Origine de requête invalide."})
            return
        json_response(self, 200, {"status": "shutting_down"})
        threading.Timer(0.2, self.server.shutdown).start()

    def export_docx(self):
        try:
            request = self.read_json()
            title = str(request.get("title", "Sans titre")).strip() or "Sans titre"
            content = request.get("content", "")
            if not isinstance(content, str) or len(content) > 1_000_000:
                json_response(self, 400, {"error": "Le document est invalide ou trop volumineux."})
                return
            body = create_word_document(title, content)
            self.send_response(200)
            self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Content-Disposition", "attachment; filename=\"document.docx\"")
            self.end_headers()
            self.wfile.write(body)
        except Exception as error:
            json_response(self, 500, {"error": "Impossible de créer le document Word : " + str(error)})

    def get_status(self):
        try:
            with urllib.request.urlopen(OLLAMA_URL + "/api/tags", timeout=2) as response:
                models = json.loads(response.read().decode("utf-8")).get("models", [])
            ollama_online = True
            model_ready = any(item.get("name") == OLLAMA_MODEL for item in models)
        except (OSError, ValueError, urllib.error.URLError):
            ollama_online = False
            model_ready = False
        try:
            import importlib.util
            whisper_ready = importlib.util.find_spec("faster_whisper") is not None
            pocket_tts_ready = importlib.util.find_spec("pocket_tts") is not None
            qwen_tts_ready = importlib.util.find_spec("qwen_tts") is not None
        except (ImportError, ValueError):
            whisper_ready = False
            pocket_tts_ready = False
            qwen_tts_ready = False
        json_response(self, 200, {
            "ollama_online": ollama_online,
            "model_ready": model_ready,
            "model": OLLAMA_MODEL,
            "whisper_ready": whisper_ready,
            "pocket_tts_ready": pocket_tts_ready,
            "qwen_tts_ready": qwen_tts_ready,
            "whisper_model": WHISPER_MODEL,
        })

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length > 2_000_000:
            raise ValueError("La requête est trop volumineuse.")
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def improve_text(self):
        try:
            request = self.read_json()
            text = request.get("text", "").strip()
            if not text:
                json_response(self, 400, {"error": "Écrivez ou sélectionnez du texte à améliorer."})
                return
            if len(text) > 40_000:
                json_response(self, 400, {"error": "Limite de 40 000 caractères par demande."})
                return
            tone = request.get("tone", "Clair et naturel")
            goal = request.get("goal", "Corriger et améliorer")
            instructions = request.get("instructions", "").strip()
            prompt = (
                "Objectif: " + goal + "\nTon: " + tone + "\n"
                "Consignes supplémentaires: " + (instructions or "aucune") + "\n\n"
                "Révise le texte entre les balises. Garde son sens, ses faits, ses noms et sa langue. "
                "Corrige l'orthographe, la grammaire et la ponctuation.\n"
                "<texte>\n" + text + "\n</texte>"
            )
            payload = json.dumps({
                "model": OLLAMA_MODEL,
                "messages": [
                    {"role": "system", "content": "Tu es un correcteur francophone. Réponds exclusivement avec le texte révisé. N'affiche jamais d'analyse, de raisonnement, de plan, de préambule, de commentaire ni de markdown."},
                    {"role": "user", "content": prompt},
                ],
                "stream": False,
                "think": False,
                "options": {"temperature": 0.35, "num_predict": 384},
            }).encode("utf-8")
            req = urllib.request.Request(
                OLLAMA_URL + "/api/chat", data=payload,
                headers={"Content-Type": "application/json"}, method="POST"
            )
            with urllib.request.urlopen(req, timeout=180) as response:
                result = json.loads(response.read().decode("utf-8"))
            improved = result.get("message", {}).get("content", "").strip()
            if not improved:
                raise ValueError("Le modèle n'a pas retourné de texte.")
            json_response(self, 200, {"text": improved})
        except TimeoutError:
            json_response(self, 504, {"error": "Le modèle local met trop de temps à répondre. Réessayez avec un passage plus court."})
        except urllib.error.URLError:
            json_response(self, 503, {"error": "Ollama est inaccessible. Vérifiez qu'il est démarré et que le modèle " + OLLAMA_MODEL + " est installé."})
        except (ValueError, KeyError, json.JSONDecodeError) as error:
            json_response(self, 400, {"error": str(error) or "Requête invalide."})
        except Exception as error:
            json_response(self, 500, {"error": "Erreur IA locale: " + str(error)})

    def transcribe_audio(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 30_000_000:
            json_response(self, 400, {"error": "Enregistrement vide ou supérieur à 30 Mo."})
            return
        try:
            import importlib.util
            if importlib.util.find_spec("faster_whisper") is None:
                json_response(self, 503, {"error": "Whisper n'est pas installé. Lancez install.bat puis redémarrez l'application."})
                return
            message = read_multipart(self, length)
            audio_part = next((part for part in message.iter_parts()
                               if part.get_param("name", header="content-disposition") == "audio"), None)
            if audio_part is None:
                json_response(self, 400, {"error": "Aucun enregistrement reçu."})
                return
            suffix = Path(audio_part.get_filename() or "recording.webm").suffix or ".webm"
            audio_path = None
            try:
                with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as audio_file:
                    audio_file.write(audio_part.get_payload(decode=True) or b"")
                    audio_path = audio_file.name
                global _whisper_engine
                with _whisper_lock:
                    if _whisper_engine is None:
                        from faster_whisper import WhisperModel
                        _whisper_engine = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8")
                    segments, _ = _whisper_engine.transcribe(
                        audio_path, language="fr", beam_size=1, temperature=0.0,
                        condition_on_previous_text=False, vad_filter=True,
                        initial_prompt="Transcription en français. Ponctuation naturelle, noms propres exacts."
                    )
                    text = " ".join(segment.text.strip() for segment in segments).strip()
                json_response(self, 200, {"text": text})
            finally:
                if audio_path and os.path.exists(audio_path):
                    os.unlink(audio_path)
        except Exception as error:
            json_response(self, 500, {"error": "Erreur de transcription locale: " + str(error)})

    def log_message(self, format_string, *args):
        print("[%s] %s" % (self.log_date_time_string(), format_string % args))


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), EditorHandler)
    print("Plume est prêt sur http://%s:%s" % (HOST, PORT), flush=True)
    threading.Timer(0.8, lambda: webbrowser.open("http://%s:%s" % (HOST, PORT))).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nArrêt de Plume.")
    finally:
        server.server_close()
