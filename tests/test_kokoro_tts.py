import json
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import patch

import app


class KokoroTtsTests(unittest.TestCase):
    def setUp(self):
        self.server = app.ThreadingHTTPServer(("127.0.0.1", 0), app.EditorHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.origin = "http://127.0.0.1:" + str(self.server.server_port)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def post_speak(self, voice_id):
        request = Request(
            self.origin + "/api/speak",
            data=json.dumps({
                "text": "Bonjour.",
                "voice_id": voice_id,
                "tts_model": "kokoro",
            }).encode("utf-8"),
            headers={"Content-Type": "application/json", "Origin": self.origin},
        )
        return urlopen(request)

    def test_lists_supported_preset_voices_and_languages(self):
        with urlopen(self.origin + "/api/kokoro-voices") as response:
            result = json.loads(response.read().decode("utf-8"))
        voices = {voice["id"]: voice for voice in result["voices"]}
        self.assertEqual(voices["ff_siwis"]["language_code"], "f")
        self.assertEqual(voices["af_heart"]["language_code"], "a")

    def test_kokoro_uses_preset_voice_without_a_recorded_profile(self):
        audio = b"RIFF-test-wav"
        with patch.object(app, "request_kokoro_audio", return_value=audio) as generate_audio:
            with self.post_speak("ff_siwis") as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers["Content-Type"], "audio/wav")
                self.assertEqual(response.read(), audio)
        generate_audio.assert_called_once_with("Bonjour.", "ff_siwis")

    def test_kokoro_rejects_unknown_preset_voice(self):
        with patch.object(app, "request_kokoro_audio") as generate_audio:
            with self.assertRaises(HTTPError) as error:
                self.post_speak("unknown_voice")
            self.assertEqual(error.exception.code, 400)
            result = json.loads(error.exception.read().decode("utf-8"))
            self.assertIn("voix prédéfinie", result["error"])
            generate_audio.assert_not_called()


if __name__ == "__main__":
    unittest.main()
