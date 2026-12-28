import io
import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import patch

from app import EditorHandler, OLLAMA_MODEL


class TranslationTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), EditorHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.origin = "http://127.0.0.1:" + str(self.server.server_port)

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def make_request(self, payload, origin=None):
        return Request(
            self.origin + "/api/translate",
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Origin": origin or self.origin,
            },
        )

    def test_translates_to_selected_language_using_local_ollama_model(self):
        response = io.BytesIO(json.dumps({
            "message": {"content": "Guten Morgen."},
        }).encode("utf-8"))
        with patch("app.urllib.request.urlopen", return_value=response) as ollama:
            with urlopen(self.make_request({"text": "Bonjour.", "language": "de"})) as result:
                self.assertEqual(json.loads(result.read().decode("utf-8")), {"text": "Guten Morgen."})

        model_request = ollama.call_args.args[0]
        self.assertTrue(model_request.full_url.endswith("/api/chat"))
        payload = json.loads(model_request.data.decode("utf-8"))
        self.assertEqual(payload["model"], OLLAMA_MODEL)
        self.assertIn("Traduis en allemand", payload["messages"][1]["content"])
        self.assertIn("Bonjour.", payload["messages"][1]["content"])

    def test_rejects_unsupported_language_without_calling_ollama(self):
        with patch("app.urllib.request.urlopen") as ollama:
            with self.assertRaises(HTTPError) as error:
                urlopen(self.make_request({"text": "Bonjour.", "language": ["de"]}))

        self.assertEqual(error.exception.code, 400)
        ollama.assert_not_called()

    def test_rejects_foreign_origin(self):
        with patch("app.urllib.request.urlopen") as ollama:
            with self.assertRaises(HTTPError) as error:
                urlopen(self.make_request({"text": "Bonjour.", "language": "en"}, "http://example.com"))

        self.assertEqual(error.exception.code, 403)
        ollama.assert_not_called()


if __name__ == "__main__":
    unittest.main()
