import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from app import EditorHandler


class LocalTtsTests(unittest.TestCase):
    def test_speak_endpoint_rejects_removed_online_model(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), EditorHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            origin = "http://127.0.0.1:" + str(server.server_port)
            request = Request(
                origin + "/api/speak",
                data=json.dumps({
                    "text": "Bonjour.",
                    "voice_id": "gemini:Kore",
                    "tts_model": "gemini",
                }).encode("utf-8"),
                headers={"Content-Type": "application/json", "Origin": origin},
            )
            with self.assertRaises(HTTPError) as error:
                urlopen(request)
            self.assertEqual(error.exception.code, 400)
            result = json.loads(error.exception.read().decode("utf-8"))
            self.assertEqual(result["error"], "Modèle vocal inconnu.")
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
