import io
import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from docx import Document

from app import EditorHandler, docx_to_html


class DocxImportTests(unittest.TestCase):
    def make_docx(self):
        document = Document()
        document.add_heading("Introduction", level=1)
        paragraph = document.add_paragraph()
        paragraph.add_run("Important").bold = True
        paragraph.add_run(" and emphasized").italic = True
        table = document.add_table(rows=1, cols=1)
        table.cell(0, 0).text = "Cell content"
        output = io.BytesIO()
        document.save(output)
        return output.getvalue()

    def test_import_preserves_text_formatting_and_tables(self):
        content = docx_to_html(self.make_docx())

        self.assertIn("<h1>Introduction</h1>", content)
        self.assertIn("<strong>Important</strong>", content)
        self.assertIn("<em> and emphasized</em>", content)
        self.assertIn("<td><p>Cell content</p></td>", content)

    def test_rejects_invalid_docx(self):
        with self.assertRaisesRegex(ValueError, "invalide"):
            docx_to_html(b"not a Word document")

    def test_import_endpoint_accepts_same_origin_multipart_file(self):
        boundary = "PlumeDocxTestBoundary"
        file_data = self.make_docx()
        body = (
            b"--" + boundary.encode() + b"\r\n"
            b'Content-Disposition: form-data; name="file"; filename="sample.docx"\r\n'
            b"Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n"
            + file_data
            + b"\r\n--" + boundary.encode() + b"--\r\n"
        )
        server = ThreadingHTTPServer(("127.0.0.1", 0), EditorHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            origin = "http://127.0.0.1:" + str(server.server_port)
            request = Request(
                origin + "/api/import/docx",
                data=body,
                headers={
                    "Content-Type": "multipart/form-data; boundary=" + boundary,
                    "Origin": origin,
                },
            )
            with urlopen(request) as response:
                result = json.loads(response.read().decode("utf-8"))
            self.assertIn("<h1>Introduction</h1>", result["content"])
            self.assertIn("Cell content", result["content"])

            foreign_request = Request(
                origin + "/api/import/docx",
                data=body,
                headers={
                    "Content-Type": "multipart/form-data; boundary=" + boundary,
                    "Origin": "http://example.com",
                },
            )
            with self.assertRaises(HTTPError) as error:
                urlopen(foreign_request)
            self.assertEqual(error.exception.code, 403)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
