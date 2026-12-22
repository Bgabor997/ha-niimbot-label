"""python3 -m unittest test_server"""
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import server

calls = []
fail_print = False


class FakeProxy(BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.answer()

    def answer(self):
        calls.append(self.path)
        bad = fail_print and self.path == "/print"
        self.send_response(500 if bad else 200)
        self.end_headers()
        self.wfile.write(json.dumps({"error": "nincs papír"} if bad else {"connected": True, "devices": []}).encode())

    do_GET = answer

    def log_message(self, *a):
        pass


def start(handler):
    s = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{s.server_port}"


class Test(unittest.TestCase):
    def setUp(self):
        global fail_print
        fail_print = False
        calls.clear()
        self.dir = Path(tempfile.mkdtemp())
        server.OPTIONS = self.dir / "options.json"
        server.OPTIONS.write_text(json.dumps({"storage_path": str(self.dir / "d"), "ble_proxy_url": start(FakeProxy)}))
        server.INGRESS = "127.0.0.1"
        server.Handler.log_message = lambda *a: None
        self.url = start(server.Handler)

    def call(self, method, path, body=None):
        req = urllib.request.Request(self.url + path, method=method, data=None if body is None else json.dumps(body).encode())
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_designs(self):
        path = "/api/designs/" + "a" * 32
        doc = {"name": "Kábel", "canvas": {"objects": []}}
        self.assertEqual(self.call("PUT", path, doc)[0], 200)
        self.assertEqual(self.call("GET", path), (200, doc))
        self.assertEqual(self.call("PUT", path, {"name": " "})[0], 400)
        (self.dir / "d" / "rossz.json").write_text("{")
        self.assertEqual(self.call("GET", "/api/designs")[1], [{"id": "a" * 32, "name": "Kábel"}])
        self.assertEqual(self.call("DELETE", path)[0], 200)
        self.assertEqual(self.call("GET", path)[0], 404)

    def test_no_traversal_and_only_ingress(self):
        self.assertEqual(self.call("GET", "/../server.py")[0], 404)
        self.assertEqual(self.call("GET", "/api/designs/../options")[0], 404)
        server.INGRESS = "172.30.32.2"
        self.assertEqual(self.call("GET", "/api/designs")[0], 403)

    def test_print(self):
        global fail_print
        job = {"image": "eA==", "copies": 1, "density": 3, "direction": "top", "address": "aa:bb"}
        self.assertEqual(self.call("POST", "/api/print", job)[0], 200)
        self.assertEqual(calls, ["/connected", "/disconnect", "/connect", "/print", "/disconnect"])
        self.assertEqual(self.call("POST", "/api/print", {**job, "copies": 0})[0], 400)
        fail_print = True
        code, body = self.call("POST", "/api/print", job)
        self.assertEqual((code, calls[-1]), (400, "/disconnect"))
        self.assertIn("nincs papír", body["error"])


if __name__ == "__main__":
    os.chdir(Path(__file__).parent)
    unittest.main()
