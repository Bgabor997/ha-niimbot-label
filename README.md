# Niimbot címketervező – Home Assistant addon

Címkék tervezése a HA oldalsávjából, közös tárolással, nyomtatás Niimbot B1 / D110 nyomtatóra egy hálózati BLE proxyn át.

    böngésző → HA ingress → addon → HTTP → BLE proxy (Raspberry Pi) → Bluetooth → nyomtató

## Telepítés

1. **BLE proxy** egy Pi-n a nyomtatók közelében: másold oda a `ble-proxy` mappát, és futtasd rootként: `./install.sh <HA IP>`. Ez a
   [niimblue-node](https://github.com/MultiMote/niimblue-node) szervert telepíti az 5000-es porton, csak a HA-nak elérhetően.
2. **Addon**: HA → Addonok → Tárolók → ennek a repónak az URL-je, majd telepítés.
3. **Beállítások**: `ble_proxy_url` (pl. `http://192.168.1.50:5000`) és `storage_path` (`/data/…`, `/share/…` vagy `/media/…`).
   Tárhelyváltáskor a meglévő terveket (`*.json`) kézzel kell átmásolni.

D110_M esetén nyomtatás előtt frissítsd a firmware-t: régi verzióval több
[tönkrement nyomtatót](https://github.com/MultiMote/niimbluelib/issues/1) jelentettek.

## Fejlesztés

`cd niimbot_label && python3 -m unittest test_server`  
`ble-proxy/resync.test.cjs`: `npm install @mmote/niimblue-node@1.4.1` után `node --test`
