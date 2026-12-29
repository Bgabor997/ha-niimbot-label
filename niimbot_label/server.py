"""Címketervező háttér: tervek JSON fájlokban, nyomtatás a niimblue-node REST szerverén (BLE proxy) át."""
import json
import mimetypes
import os
import re
import threading
import urllib.error
import urllib.parse
import urllib.request
from functools import cache
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

STATIC = Path(__file__).parent / "static"
OPTIONS = Path(os.environ.get("OPTIONS_FILE", "/data/options.json"))
INGRESS = os.environ.get("ALLOWED_CLIENT", "172.30.32.2")  # csak a HA ingress érheti el, az intézi a bejelentkezést
CORE = os.environ.get("CORE_URL", "http://supervisor/core/api")
LOW = 20  # ennyi címke alatt jelez, hogy fogy
MAX_BODY = 15 * 1024 * 1024
DESIGN = re.compile(r"/api/designs/([0-9a-f]{32})")
ROLL = re.compile(r"/api/stock/([0-9a-f]{32})")
UUID = re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
ble = threading.Lock()  # a proxy egyszerre egy nyomtatóhoz tud csatlakozni
stock_lock = threading.Lock()


class UserError(Exception):
    pass


request_lang = threading.local()  # a böngésző által kért nyelv


@cache
def translations(lang):
    return json.loads((STATIC / f"{lang}.json").read_text(encoding="utf-8")) if lang in ("en", "de", "fr", "es") else {}


def t(text, **args):
    return translations(getattr(request_lang, "value", "hu")).get(text, text).format(**args)


def options():
    return json.loads(OPTIONS.read_text())


def storage():
    path = Path(options()["storage_path"])
    path.mkdir(parents=True, exist_ok=True)
    return path


def list_designs():
    out = []
    for f in storage().glob("*.json"):
        if f.name == "stock.json":
            continue
        try:
            out.append({"id": f.stem, "name": json.loads(f.read_text())["name"]})
        except (ValueError, KeyError, TypeError):
            print(f"Hibás tervfájl, kihagyva: {f}")
    return sorted(out, key=lambda d: d["name"].lower())


def save_design(design_id, body):
    if not isinstance(body, dict) or not str(body.get("name") or "").strip() or not isinstance(body.get("canvas"), dict):
        raise UserError(t("Hiányzik a terv neve vagy tartalma"))
    write_json(storage() / f"{design_id}.json", body)


def write_json(target, body):
    tmp = target.with_suffix(".tmp")
    with tmp.open("w") as f:
        json.dump(body, f, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(target)  # félbeszakadt mentés ne rontsa el a régit


def proxy(method, path, body=None, timeout=60):
    return request("BLE proxy", options()["ble_proxy_url"], method, path, body, timeout)


def request(name, base, method, path, body=None, timeout=60, headers=None):
    if not base.startswith(("http://", "https://")):
        raise UserError(t("Nincs megadva a {name} címe az addon beállításaiban", name=name))
    req = urllib.request.Request(base.rstrip("/") + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            msg = json.load(e)["error"]
        except (ValueError, KeyError, TypeError):
            msg = f"HTTP {e.code}"
        raise UserError(t("{name} hiba: {error}", name=name, error=msg)) from e
    except (OSError, ValueError) as e:
        raise UserError(t("A {name} nem érhető el vagy nem válaszolt: {error}", name=name, error=e)) from e


def load_stock():
    try:
        return json.loads((storage() / "stock.json").read_text())
    except FileNotFoundError:
        return {"rolls": {}, "log": []}
    except ValueError as e:
        raise UserError(t("Hibás készletfájl (stock.json)")) from e


def stock_view(warning=None):
    stock = load_stock()
    return {"rolls": stock["rolls"], "log": stock["log"][:-101:-1], "low": LOW,
            "homebox": bool(options().get("homebox_url")), "warning": warning}


def homebox(method, path, body=None):
    opts = options()
    return request("Homebox", opts.get("homebox_url") or "", method, "/api/v1" + path, body, timeout=10,
                   headers={"Authorization": f"Bearer {opts.get('homebox_token') or ''}"})


def search_homebox(query, place=""):
    """Tételek és helyek név szerint, vagy a place azonosítójú hely közvetlen tartalma."""
    if place and not UUID.fullmatch(place):
        raise UserError(t("Hibás kérés"))
    opts = options()
    base = (opts.get("homebox_qr_url") or opts.get("homebox_url") or "").rstrip("/")
    out = []
    for location in ("true", "false"):  # a Homebox a helyeket csak külön kérve adja vissza
        params = urllib.parse.urlencode({**({"parentIds": place} if place else {"q": query}), "isLocation": location, "pageSize": 200 if place else 20})
        for item in homebox("GET", f"/entities?{params}")["items"]:
            asset = item.get("assetId") or ""
            link = f"/a/{asset}" if asset else f"/{'location' if location == 'true' else 'item'}/{item['id']}"
            out.append({"id": item["id"], "location": location == "true", "name": item["name"], "asset": asset, "place": (item.get("parent") or {}).get("name") or "", "link": base + link})
    return out


def left_of(stock, kind):
    return sum(r["left"] for r in stock["rolls"].values() if r["type"] == kind)


def notify_low(kind, left):
    """HA értesítés a fogyó típusról. Hibaüzenetet ad vissza, nem dob."""
    service = options().get("notify_service") or ""
    if not service:
        return None
    try:
        request("Home Assistant", CORE, "POST", "/services/" + service.replace(".", "/"),
                {"title": t("Fogy a címketekercs"), "message": t("{type}: {left} címke maradt", type=t(kind), left=left)},
                timeout=10, headers={"Authorization": f"Bearer {os.environ.get('SUPERVISOR_TOKEN', '')}"})
    except UserError as e:
        return str(e)
    return None


def sync_homebox(stock, types):
    """A megváltozott típusok Homebox tételének mennyisége = a nem üres tekercsek száma. Hibaüzenetet ad vissza, nem dob."""
    try:
        for item in options().get("homebox_items") or []:
            if item["roll"] not in types:
                continue
            if not (found := UUID.search(item["item"])):
                raise UserError(t("Hibás Homebox tétel az addon beállításaiban: {roll}", roll=item["roll"]))
            count = sum(r["type"] == item["roll"] and r["left"] > 0 for r in stock["rolls"].values())
            homebox("PATCH", f"/entities/{found[0]}", {"id": found[0], "quantity": count})
    except UserError as e:
        return str(e)
    return None


def whole(value, low, high):
    return type(value) is int and low <= value <= high


def save_roll(roll_id, body):
    if not isinstance(body, dict):
        raise UserError(t("Hibás tekercs"))
    with stock_lock:
        stock = load_stock()
        old = stock["rolls"].get(roll_id, {"uuid": "", "barcode": "", "used": 0})
        roll = {**old, **{k: body[k] for k in ("type", "total", "left") if k in body}}
        if not (isinstance(roll.get("type"), str) and 0 < len(roll["type"]) <= 80 and whole(roll.get("total"), 1, 10000)
                and whole(roll.get("left"), 0, roll["total"])):
            raise UserError(t("Hibás tekercs: a maradék nem lehet több az összesnél"))
        stock["rolls"][roll_id] = roll
        write_json(storage() / "stock.json", stock)
        return stock_view(sync_homebox(stock, {roll["type"], old.get("type")}))


def delete_roll(roll_id):
    with stock_lock:
        stock = load_stock()
        roll = stock["rolls"].pop(roll_id, None)
        write_json(storage() / "stock.json", stock)
        return stock_view(sync_homebox(stock, {roll["type"]}) if roll else None)


def read_tag():
    """A csatlakoztatott nyomtatóban lévő tekercs RFID adatai."""
    info = proxy("GET", "/rfid")
    tag = info.get("labelRfidInfo") if isinstance(info, dict) else None
    if not (isinstance(tag, dict) and tag.get("tagPresent") and tag.get("uuid") and whole(tag.get("usedPaper"), 0, 65535)):
        raise UserError(t("A nyomtató nem ismerte fel a tekercset (nincs RFID)"))
    return tag


# RFID vagy doboz vonalkódja → (típus, névleges darabszám); a neveket a static/app.js ROLLS listája adja.
BARCODES = {
    "10262260": ("B1 – 50×30", 230),
    "6977031219562": ("B1 – 40×60", 125),
    "6975746633567": ("B1 – 40×20", 320),
    "01222281": ("D110 – 40×12", 155),
    "6972842743787": ("D110 – kábel 74+35×12,5", 60),
}


def known_type(rolls, barcode):
    """A vonalkódhoz tartozó (típus, darabszám), ha a táblázatból vagy egy korábbi tekercsből ismert."""
    return BARCODES.get(barcode) or next(((r["type"], r["total"]) for r in rolls if barcode and r["barcode"] == barcode), None)


def check_roll(tag, kind):
    """Nyomtatás előtt: ha a bent lévő tekercs ismert, de más típusú, ne menjen kárba címke."""
    rolls = load_stock()["rolls"].values()
    loaded = next((r["type"] for r in rolls if r["uuid"] == tag["uuid"]), None) or (known_type(rolls, tag.get("barCode")) or [None])[0]
    if loaded and loaded != kind:
        raise UserError(t("A nyomtatóban {loaded} tekercs van, a terv viszont {type} típusú. Válaszd ki a bent lévő típust, vagy cseréld ki a tekercset.",
                          loaded=t(loaded), type=t(kind)))


def update_roll(stock, tag, kind, count):
    """Az RFID-hez tartozó tekercs maradékának frissítése; új RFID-nél egy még nem azonosított tekercshez köti, vagy újat vesz fel."""
    rolls, used = stock["rolls"], tag["usedPaper"]
    for roll_id, roll in rolls.items():
        if roll["uuid"] == tag["uuid"]:
            # Csak a különbséget vonja le, így a kézi javítás megmarad.
            roll["left"] = min(roll["total"], max(0, roll["left"] - (used - roll["used"])))
            roll["used"] = used
            return roll_id
    barcode = tag.get("barCode") or ""
    kind, count = known_type(rolls.values(), barcode) or (kind, count)
    free = [i for i, r in rolls.items() if not r["uuid"] and r["type"] == kind and r["left"] > 0]
    roll_id = min(free, key=lambda i: rolls[i]["left"]) if free else os.urandom(16).hex()
    total = rolls[roll_id]["total"] if free else count
    # Az RFID összes darabszáma (allPaper) a valódinál nagyobb (60-as tekercsen 72), ezért a névlegesből számol.
    rolls[roll_id] = {"type": kind, "total": total, "left": max(0, total - used), "uuid": tag["uuid"], "barcode": barcode, "used": used}
    return roll_id


def record(tag, kind, count, entry=None):
    with stock_lock:
        stock = load_stock()
        before = {r["type"]: left_of(stock, r["type"]) for r in stock["rolls"].values()}
        roll_id = update_roll(stock, tag, kind, count) if tag else None
        if entry:
            stock["log"].append({"time": datetime.now(timezone.utc).isoformat(timespec="seconds"), **entry,
                                 "type": stock["rolls"][roll_id]["type"] if tag else kind})
        write_json(storage() / "stock.json", stock)
        if not tag:
            return None, None
        roll = stock["rolls"][roll_id]
        warnings = [sync_homebox(stock, {roll["type"]})]
        left = left_of(stock, roll["type"])
        if before.get(roll["type"], 0) >= LOW > left:  # csak a határ átlépésekor, ne minden nyomtatásnál
            warnings.append(notify_low(roll["type"], left))
        return roll, "; ".join(filter(None, warnings)) or None


def connect(address):
    if proxy("GET", "/connected")["connected"]:  # beragadt kapcsolat egy korábbi hibából
        proxy("POST", "/disconnect", {})
    proxy("POST", "/connect", {"transport": "ble", "address": address})


def disconnect():
    try:
        proxy("POST", "/disconnect", {})
    except UserError as e:  # a nyomtatás eredményét ne takarja el
        print(f"Bontás sikertelen: {e}")


def roll_args(body):
    try:
        address, kind, count = str(body["address"]), str(body["roll"]), int(body["count"])
    except (KeyError, TypeError, ValueError) as e:
        raise UserError(t("Hibás kérés")) from e
    if not (address and 0 < len(kind) <= 80 and 1 <= count <= 10000):
        raise UserError(t("Hibás kérés"))
    return address, kind, count


def read_roll(body):
    address, kind, count = roll_args(body)
    with ble:
        connect(address)
        try:
            tag = read_tag()
        finally:
            disconnect()
    roll, warning = record(tag, kind, count)
    return {"roll": roll, "warning": warning}


def print_label(body):
    address, kind, count = roll_args(body)
    try:
        job = {"imageBase64": str(body["image"]), "quantity": int(body["copies"]), "density": int(body["density"]),
               "printDirection": body["direction"]}
    except (KeyError, TypeError, ValueError) as e:
        raise UserError(t("Hibás nyomtatási kérés")) from e
    if not (1 <= job["quantity"] <= 50 and 1 <= job["density"] <= 5 and job["printDirection"] in ("left", "top")):
        raise UserError(t("Hibás nyomtatási kérés"))
    with ble:
        connect(address)
        try:
            try:
                loaded = read_tag()
            except UserError:  # RFID nélküli tekercsre is lehet nyomtatni
                loaded = None
            if loaded:
                check_roll(loaded, kind)
            proxy("POST", "/print", job, timeout=600)
            # Innentől a címke kész: a készlet hibája csak figyelmeztetés, különben újranyomtatná a felhasználó.
            tag = warning = None
            try:
                tag = read_tag()
            except UserError as e:
                warning = t("a készlet nem frissült: {error}", error=e)
        finally:
            disconnect()
    roll = None
    try:
        roll, sync_warning = record(tag, kind, count, {"design": str(body.get("design") or "")[:80], "copies": job["quantity"]})
        warning = warning or sync_warning
    except (UserError, OSError) as e:
        warning = t("a készlet nem frissült: {error}", error=e)
    return {"roll": roll, "warning": warning}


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
            raise UserError(t("Túl nagy terv (legfeljebb 15 MB)"))
        try:
            return json.loads(self.rfile.read(size))
        except ValueError as e:
            raise UserError(t("Hibás JSON")) from e

    def route(self):
        path, _, query = self.path.partition("?")
        call = (self.command, path)
        if call == ("GET", "/api/designs"):
            return self.reply(list_designs())
        if call == ("POST", "/api/scan"):
            return self.reply(scan())
        if call == ("POST", "/api/print"):
            return self.reply(print_label(self.body()))
        if call == ("GET", "/api/stock"):
            return self.reply(stock_view())
        if call == ("GET", "/api/homebox"):
            args = urllib.parse.parse_qs(query)
            return self.reply(search_homebox(args.get("q", [""])[0], args.get("place", [""])[0]))
        if call == ("POST", "/api/stock/read"):
            return self.reply(read_roll(self.body()))
        if m := ROLL.fullmatch(path):
            if self.command == "PUT":
                return self.reply(save_roll(m[1], self.body()))
            if self.command == "DELETE":
                return self.reply(delete_roll(m[1]))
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
        return self.reply({"error": t("Nincs ilyen oldal")}, 404)

    def handle_request_safely(self):
        request_lang.value = (self.headers.get("Accept-Language") or "hu")[:2]
        if self.client_address[0] != INGRESS:
            return self.reply({"error": t("Csak a Home Assistantból érhető el")}, 403)
        try:
            self.route()
        except UserError as e:
            self.reply({"error": str(e)}, 400)
        except OSError as e:
            print(f"{self.command} {self.path}: {e}")
            self.reply({"error": t("Tárhely hiba: {error}", error=e)}, 500)

    do_GET = do_POST = do_PUT = do_DELETE = handle_request_safely


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8099"))), Handler).serve_forever()
