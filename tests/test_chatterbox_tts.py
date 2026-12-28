import json
import tempfile
import threading
import unittest
import wave
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import app


class ChatterboxTtsTests(unittest.TestCase):
    def setUp(self):
        self.server = app.ThreadingHTTPServer(("127.0.0.1", 0), app.EditorHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.origin = "http://127.0.0.1:" + str(self.server.server_port)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def create_voice(self, directory, duration):
        voice_id = "0123456789abcdef0123456789abcdef"
        (directory / (voice_id + ".json")).write_text(
            json.dumps({"id": voice_id, "name": "Test"}),
            encoding="utf-8",
        )
        with wave.open(str(directory / (voice_id + ".wav")), "wb") as sample:
            sample.setnchannels(1)
            sample.setsampwidth(2)
            sample.setframerate(24000)
            sample.writeframes(b"\0\0" * int(24000 * duration))
        return voice_id

    def post_speak(self, voice_id, model):
        request = Request(
            self.origin + "/api/speak",
            data=json.dumps({
                "text": "Hello.",
                "voice_id": voice_id,
                "tts_model": model,
            }).encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": self.origin},
        )
        return urlopen(request)

    def test_chatterbox_rejects_samples_of_five_seconds_or_less(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            voice_id = self.create_voice(Path(temporary_directory), 5)
            with patch.object(app, "VOICE_DIR", Path(temporary_directory)):
                with patch.object(app, "request_chatterbox_audio") as generate_audio:
                    with self.assertRaises(HTTPError) as error:
                        self.post_speak(voice_id, "chatterbox-turbo")
                    self.assertEqual(error.exception.code, 400)
                    result = json.loads(error.exception.read().decode("utf-8"))
                    self.assertIn("plus de 5 secondes", result["error"])
                    generate_audio.assert_not_called()

    def test_turbo_and_nano_requests_are_forwarded_to_the_worker(self):
        audio = b"RIFF-test-wav"
        with tempfile.TemporaryDirectory() as temporary_directory:
            voice_id = self.create_voice(Path(temporary_directory), 5.1)
            with patch.object(app, "VOICE_DIR", Path(temporary_directory)):
                with patch.object(app, "request_chatterbox_audio", return_value=audio) as generate_audio:
                    for model in ("chatterbox-turbo", "chatterbox-nano"):
                        with self.subTest(model=model):
                            with self.post_speak(voice_id, model) as response:
                                self.assertEqual(response.status, 200)
                                self.assertEqual(response.headers["Content-Type"], "audio/wav")
                                self.assertEqual(response.read(), audio)
                    self.assertEqual(
                        [call.args[2] for call in generate_audio.call_args_list],
                        ["chatterbox-turbo", "chatterbox-nano"],
                    )


if __name__ == "__main__":
    unittest.main()
