# Niimbot címketervező – Home Assistant addon

Címkék tervezése a HA oldalsávjából, közös tárolással, nyomtatás Niimbot B1 / D110 nyomtatóra egy hálózati BLE proxyn át.

    böngésző → HA ingress → addon → HTTP → BLE proxy (Raspberry Pi) → Bluetooth → nyomtató

## Telepítés

1. **BLE proxy** egy Pi-n a nyomtatók közelében: másold oda a `ble-proxy` mappát, és futtasd rootként: `./install.sh <HA IP>`. Ez a
   [niimblue-node](https://github.com/MultiMote/niimblue-node) szervert telepíti az 5000-es porton, csak a HA-nak elérhetően.
2. **Addon**: HA → Addonok → Tárolók → ennek a repónak az URL-je, majd telepítés.
3. **Beállítások**: `ble_proxy_url` (pl. `http://192.168.1.50:5000`) és `storage_path` (`/data/…`, `/share/…` vagy `/media/…`).
   Tárhelyváltáskor a meglévő terveket és a készletet (`*.json`) kézzel kell átmásolni.

## Készlet

A **Készlet** nézet a tekercseket és az utolsó 100 nyomtatást mutatja. Nyomtatás után (vagy a „Bent lévő tekercs beolvasása” gombbal) az
addon a tekercs RFID-jéből olvassa ki az elhasznált darabszámot, és a névleges darabszámból levonja. A kézzel átírt maradék megmarad, onnan
számol tovább. RFID nélküli tekercsnél a nyomtatás naplózódik, de a maradékot kézzel kell átírni.

Homebox szinkron (nem kötelező): `homebox_url`, `homebox_token` és `homebox_items` (tekercstípus → Homebox tétel). A tétel mennyisége a nem
üres tekercsek száma lesz, ezért **előbb vedd fel az összes tekercset**, és csak utána állítsd be.

D110_M esetén nyomtatás előtt frissítsd a firmware-t: régi verzióval több
[tönkrement nyomtatót](https://github.com/MultiMote/niimbluelib/issues/1) jelentettek.

## Fejlesztés

`cd niimbot_label && python3 -m unittest test_server`  
`ble-proxy/resync.test.cjs`: `npm install @mmote/niimblue-node@1.4.1` után `node --test`
