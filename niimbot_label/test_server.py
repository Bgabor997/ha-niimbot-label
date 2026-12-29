"""python3 -m unittest test_server"""
import json
import os
import re
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import server

JOB = {"image": "eA==", "copies": 1, "density": 3, "direction": "top", "address": "aa:bb", "roll": "D110 – 40×12", "count": 155}
calls = []
fail_print = False
tag = None
patches = []
posts = []


class FakeProxy(BaseHTTPRequestHandler):
    def do_POST(self):
        posts.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
        self.answer()

    def answer(self):
        calls.append(self.path)
        bad = fail_print and self.path == "/print"
        self.send_response(500 if bad else 200)
        self.end_headers()
        self.wfile.write(json.dumps({"error": "nincs papír"} if bad else {"connected": True, "devices": []}).encode())

    def do_GET(self):
        if self.path.startswith("/api/v1/entities?"):  # Homebox
            calls.append(self.path)
            place = "isLocation=true" in self.path
            item = {"id": "i1", "name": "Doboz", "assetId": ""} if place else {"id": "i2", "name": "Lámpa", "assetId": "000-001", "parent": {"name": "Doboz"}}
            self.send_response(200)
            self.end_headers()
            return self.wfile.write(json.dumps({"items": [item]}).encode())
        if self.path != "/rfid":
            return self.answer()
        calls.append(self.path)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({"labelRfidInfo": tag or {"tagPresent": False}}).encode())

    def do_PATCH(self):  # Homebox
        patches.append((self.path, self.headers["Authorization"], json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b"{}")

    def log_message(self, *a):
        pass


def start(handler):
    s = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{s.server_port}"


class Test(unittest.TestCase):
    def setUp(self):
        global fail_print, tag
        fail_print, tag = False, None
        calls.clear()
        patches.clear()
        posts.clear()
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
        job = JOB
        self.assertEqual(self.call("POST", "/api/print", job)[0], 200)
        self.assertEqual(calls, ["/connected", "/disconnect", "/connect", "/rfid", "/print", "/rfid", "/disconnect"])
        self.assertEqual(self.call("POST", "/api/print", {**job, "copies": 0})[0], 400)
        fail_print = True
        code, body = self.call("POST", "/api/print", job)
        self.assertEqual((code, calls[-1]), (400, "/disconnect"))
        self.assertIn("nincs papír", body["error"])

    def test_known_barcode(self):
        tag = {"uuid": "u1", "barCode": "10262260", "usedPaper": 3}
        stock = {"rolls": {"a": {"type": "B1 – 40×60", "total": 125, "left": 125, "uuid": "", "barcode": "", "used": 0}}}
        roll = stock["rolls"][server.update_roll(stock, tag, "B1 – 40×60", 125)]
        self.assertEqual((roll["type"], roll["left"], stock["rolls"]["a"]["uuid"]), ("B1 – 50×30", 227, ""))
        rolls = dict(re.findall(r'name: "([^"]+)", type: .*?count: (\d+)', (Path(server.__file__).parent / "static/app.js").read_text()))
        for kind, total in server.BARCODES.values():
            self.assertEqual(rolls[kind], str(total))

    def test_stock(self):
        global tag
        a, b = "/api/stock/" + "a" * 32, "/api/stock/" + "b" * 32
        kind = JOB["roll"]
        self.call("PUT", a, {"type": kind, "total": 60, "left": 60})
        self.call("PUT", b, {"type": kind, "total": 60, "left": 60})
        self.assertEqual(self.call("PUT", a, {"left": 61})[0], 400)
        # első RFID: a meglévő tekercshez kötődik, a névleges darabszámból számol
        tag = {"tagPresent": True, "uuid": "u1", "barCode": "697", "allPaper": 72, "usedPaper": 3}
        self.assertEqual(self.call("POST", "/api/stock/read", JOB)[1]["roll"]["left"], 57)
        # kézi javítás után a különbséget vonja le
        self.call("PUT", a, {"left": 50})
        tag["usedPaper"] = 5
        self.assertEqual(self.call("POST", "/api/print", {**JOB, "copies": 2, "design": "Kábel"})[1], {"roll": {
            "type": kind, "total": 60, "left": 48, "uuid": "u1", "barcode": "697", "used": 5}, "warning": None})
        # új RFID ismert vonalkóddal: a másik bontatlan tekercs, akkor is, ha más típus van kiválasztva
        tag = {**tag, "uuid": "u2", "usedPaper": 1}
        self.call("POST", "/api/stock/read", {**JOB, "roll": "más"})
        # más típusra készült terv nem megy ki, sem ismert RFID-del, sem csak a vonalkód alapján
        for uuid in ("u2", "u3"):
            tag["uuid"] = uuid
            calls.clear()
            code, body = self.call("POST", "/api/print", {**JOB, "roll": "más"})
            self.assertEqual((code, "/print" in calls, calls[-1]), (400, False, "/disconnect"))
            self.assertIn(kind, body["error"])
        # RFID nélkül a nyomtatás sikeres, naplózódik, de figyelmeztet
        tag = None
        code, body = self.call("POST", "/api/print", JOB)
        self.assertEqual((code, body["roll"]), (200, None))
        self.assertIn("RFID", body["warning"])
        stock = self.call("GET", "/api/stock")[1]
        self.assertEqual(sorted(r["left"] for r in stock["rolls"].values()), [48, 59])
        self.assertEqual([(e["design"], e["copies"], e["type"]) for e in stock["log"]], [("", 1, kind), ("Kábel", 2, kind)])
        self.assertEqual(self.call("GET", "/api/designs")[1], [])
        self.assertEqual(len(self.call("DELETE", a)[1]["rolls"]), 1)

    def test_homebox(self):
        opts, item = json.loads(server.OPTIONS.read_text()), "1a26b3cb-a1c5-40bf-820a-4d73a1384391"
        opts |= {"homebox_url": opts["ble_proxy_url"], "homebox_token": "t", "homebox_items": [{"roll": JOB["roll"], "item": f"http://x/item/{item}"}]}
        server.OPTIONS.write_text(json.dumps(opts))
        path = "/api/stock/" + "a" * 32
        self.call("PUT", path, {"type": JOB["roll"], "total": 60, "left": 60})
        self.call("PUT", path, {"left": 0})
        self.call("PUT", "/api/stock/" + "b" * 32, {"type": "más", "total": 60, "left": 60})
        self.assertEqual(patches, [(f"/api/v1/entities/{item}", "Bearer t", {"id": item, "quantity": n}) for n in (1, 0)])
        server.OPTIONS.write_text(json.dumps({**opts, "homebox_url": "http://127.0.0.1:1"}))
        code, body = self.call("PUT", path, {"left": 5})
        self.assertEqual((code, body["rolls"]["a" * 32]["left"]), (200, 5))
        self.assertIn("Homebox", body["warning"])

    def test_homebox_search(self):
        opts = json.loads(server.OPTIONS.read_text())
        self.assertEqual(self.call("GET", "/api/homebox?q=x")[0], 400)
        server.OPTIONS.write_text(json.dumps({**opts, "homebox_url": opts["ble_proxy_url"], "homebox_qr_url": "https://h.example/"}))
        self.assertEqual(self.call("GET", "/api/homebox?q=l%C3%A1mpa%26x")[1], [
            {"id": "i1", "location": True, "name": "Doboz", "asset": "", "place": "", "link": "https://h.example/location/i1"},
            {"id": "i2", "location": False, "name": "Lámpa", "asset": "000-001", "place": "Doboz", "link": "https://h.example/a/000-001"}])
        self.assertIn("q=l%C3%A1mpa%26x&", calls[-1])
        place = "1a26b3cb-a1c5-40bf-820a-4d73a1384391"
        self.assertEqual(len(self.call("GET", "/api/homebox?place=" + place)[1]), 2)
        self.assertIn(f"?parentIds={place}&", calls[-1])
        self.assertEqual(self.call("GET", "/api/homebox?place=x%26q")[0], 400)

    def test_low_notification(self):
        global tag
        opts = json.loads(server.OPTIONS.read_text())
        server.CORE = opts["ble_proxy_url"]
        server.OPTIONS.write_text(json.dumps({**opts, "notify_service": "notify.telefon"}))
        sent = lambda: [body for path, body in posts if path == "/services/notify/telefon"]
        self.call("PUT", "/api/stock/" + "a" * 32, {"type": JOB["roll"], "total": 60, "left": 60})
        for used, count in ((40, 0), (41, 1), (42, 1)):  # 20, 19, 18 marad: csak a határ átlépésekor szól
            tag = {"tagPresent": True, "uuid": "u1", "barCode": "", "usedPaper": used}
            self.assertIsNone(self.call("POST", "/api/print", JOB)[1]["warning"])
            self.assertEqual(len(sent()), count)
        self.assertEqual(sent()[0]["message"], f"{JOB['roll']}: 19 címke maradt")

    def test_translations(self):
        here = Path(server.__file__).parent
        js, templates, py, html = ((here / f).read_text() for f in ("static/app.js", "static/templates.js", "server.py", "static/index.html"))
        js += templates
        used = set(re.findall(r'\bt\((?:left < stock.low \? "[^"]+" : )?"([^"]+)"', js + py)) | set(re.findall(r'stock.low \? "([^"]+)"', js))
        used |= set(re.findall(r'name: "([^"]+)"', js)) | set(re.findall(r'(?:aria-label|placeholder)="([^"]+)"', html))
        used |= {s.strip() for s in re.findall(r">([^<>]+)<", html) if s.strip()} - {"RFID"}
        for lang in ("en", "de", "fr", "es"):
            texts = json.loads((here / f"static/{lang}.json").read_text())
            self.assertEqual(set(texts), used, lang)
            for key, value in texts.items():
                self.assertEqual(sorted(re.findall(r"{\w+}", key)), sorted(re.findall(r"{\w+}", value)), (lang, key))
        req = urllib.request.Request(self.url + "/api/nincs", headers={"Accept-Language": "de-DE,en"})
        with self.assertRaises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(req)
        self.assertEqual(json.load(e.exception)["error"], "Seite nicht gefunden")

    def test_template_icons(self):
        here = Path(server.__file__).parent / "static"
        used = set(re.findall(r'icon2?: "([^"]+)"', (here / "templates.js").read_text()))
        icons = set(json.loads((here / "icons.json").read_text()))
        self.assertLessEqual(used, icons)
        for lang in ("hu", "en", "de", "fr", "es"):
            self.assertEqual(set(json.loads((here / f"icon-words-{lang}.json").read_text())), icons, lang)

    def test_roll_names_match_config(self):
        here = Path(server.__file__).parent
        names = re.findall(r'\{ name: "([^"]+)", type:', (here / "static/app.js").read_text())
        self.assertIn(f"list({'|'.join(names)})", (here / "config.yaml").read_text())


if __name__ == "__main__":
    os.chdir(Path(__file__).parent)
    unittest.main()
