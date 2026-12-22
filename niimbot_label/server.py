"""Címketervező háttér: tervek JSON fájlokban, nyomtatás a niimblue-node REST szerverén (BLE proxy) át."""
import json
import mimetypes
import os
import re
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

STATIC = Path(__file__).parent / "static"
OPTIONS = Path(os.environ.get("OPTIONS_FILE", "/data/options.json"))
INGRESS = os.environ.get("ALLOWED_CLIENT", "172.30.32.2")  # csak a HA ingress érheti el, az intézi a bejelentkezést
MAX_BODY = 15 * 1024 * 1024
DESIGN = re.compile(r"/api/designs/([0-9a-f]{32})")
ble = threading.Lock()  # a proxy egyszerre egy nyomtatóhoz tud csatlakozni


class UserError(Exception):
    pass


def options():
    return json.loads(OPTIONS.read_text())


def storage():
    path = Path(options()["storage_path"])
    path.mkdir(parents=True, exist_ok=True)
    return path


def list_designs():
    out = []
    for f in storage().glob("*.json"):
        try:
            out.append({"id": f.stem, "name": json.loads(f.read_text())["name"]})
        except (ValueError, KeyError, TypeError):
            print(f"Hibás tervfájl, kihagyva: {f}")
    return sorted(out, key=lambda d: d["name"].lower())


def save_design(design_id, body):
    if not isinstance(body, dict) or not str(body.get("name") or "").strip() or not isinstance(body.get("canvas"), dict):
        raise UserError("Hiányzik a terv neve vagy tartalma")
    target = storage() / f"{design_id}.json"
    tmp = target.with_suffix(".tmp")
    with tmp.open("w") as f:
        json.dump(body, f, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(target)  # félbeszakadt mentés ne rontsa el a régit


def proxy(method, path, body=None, timeout=60):
    base = options()["ble_proxy_url"].rstrip("/")
    if not base.startswith(("http://", "https://")):
        raise UserError("Nincs megadva a BLE proxy címe az addon beállításaiban")
    req = urllib.request.Request(base + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            msg = json.load(e)["error"]
        except (ValueError, KeyError, TypeError):
            msg = f"HTTP {e.code}"
        raise UserError(f"BLE proxy hiba: {msg}") from e
    except (OSError, ValueError) as e:
        raise UserError(f"A BLE proxy nem érhető el vagy nem válaszolt: {e}") from e


def print_label(body):
    try:
        job = {"imageBase64": str(body["image"]), "quantity": int(body["copies"]), "density": int(body["density"]),
               "printDirection": body["direction"]}
        address = str(body["address"])
    except (KeyError, TypeError, ValueError) as e:
        raise UserError("Hibás nyomtatási kérés") from e
    if not (address and 1 <= job["quantity"] <= 50 and 1 <= job["density"] <= 5 and job["printDirection"] in ("left", "top")):
        raise UserError("Hibás nyomtatási kérés")
    with ble:
        if proxy("GET", "/connected")["connected"]:  # beragadt kapcsolat egy korábbi hibából
            proxy("POST", "/disconnect", {})
        proxy("POST", "/connect", {"transport": "ble", "address": address})
        try:
            proxy("POST", "/print", job, timeout=600)
        finally:
            try:
                proxy("POST", "/disconnect", {})
            except UserError as e:  # a nyomtatás eredményét ne takarja el
                print(f"Bontás sikertelen: {e}")
    return {"ok": True}


def scan():
    with ble:
        return proxy("POST", "/scan", {"transport": "ble", "timeout": 6000})


class Handler(BaseHTTPRequestHandler):
    def reply(self, data, status=200, ctype="application/json"):
        body = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "max-age=604800" if ctype.startswith("font/") else "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        size = int(self.headers.get("Content-Length") or 0)
        if size > MAX_BODY:
            self.close_connection = True
            raise UserError("Túl nagy terv (legfeljebb 15 MB)")
        try:
            return json.loads(self.rfile.read(size))
        except ValueError as e:
            raise UserError("Hibás JSON") from e

    def route(self):
        path = self.path.split("?")[0]
        call = (self.command, path)
        if call == ("GET", "/api/designs"):
            return self.reply(list_designs())
        if call == ("POST", "/api/scan"):
            return self.reply(scan())
        if call == ("POST", "/api/print"):
            return self.reply(print_label(self.body()))
        if m := DESIGN.fullmatch(path):
            file = storage() / f"{m[1]}.json"
            if self.command == "PUT":
                save_design(m[1], self.body())
                return self.reply({"ok": True})
            if self.command == "DELETE":
                file.unlink(missing_ok=True)
                return self.reply({"ok": True})
            if self.command == "GET" and file.is_file():
                return self.reply(file.read_bytes())
        name = path.lstrip("/") or "index.html"
        if self.command == "GET" and name in os.listdir(STATIC):
            return self.reply((STATIC / name).read_bytes(), ctype=mimetypes.guess_type(name)[0] or "font/sfnt")
        return self.reply({"error": "Nincs ilyen oldal"}, 404)

    def handle_request_safely(self):
        if self.client_address[0] != INGRESS:
            return self.reply({"error": "Csak a Home Assistantból érhető el"}, 403)
        try:
            self.route()
        except UserError as e:
            self.reply({"error": str(e)}, 400)
        except OSError as e:
            print(f"{self.command} {self.path}: {e}")
            self.reply({"error": f"Tárhely hiba: {e}"}, 500)

    do_GET = do_POST = do_PUT = do_DELETE = handle_request_safely


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8099"))), Handler).serve_forever()
