# Niimbot Design&Print – Home Assistant add-on

Design labels from the HA sidebar, keep them in shared storage, and print them on a Niimbot B1 / D110 printer through a networked BLE proxy.

    browser → HA ingress → add-on → HTTP → BLE proxy (Raspberry Pi) → Bluetooth → printer

## Installation

1. **BLE proxy** on a Pi near the printers: copy the `ble-proxy` folder to it and run `./install.sh <HA IP>` as root. This installs the
   [niimblue-node](https://github.com/MultiMote/niimblue-node) server on port 5000, reachable only from HA.
2. **Add-on**: HA → Add-ons → Repositories → add the URL of this repository, then install.
3. **Configuration**: `ble_proxy_url` (e.g. `http://192.168.1.50:5000`) and `storage_path` (`/data/…`, `/share/…` or `/media/…`).
   When you change the storage path, copy the existing designs and stock (`*.json`) by hand.

If you have a D110_M, update its firmware before printing: several
[bricked printers](https://github.com/MultiMote/niimbluelib/issues/1) were reported with old versions.

The **Templates** view has ready-made labels (kitchen, pantry and freezer, holidays, home, school, warnings) that adapt to the selected label
size; every element can be edited afterwards. They are defined in `niimbot_label/static/templates.js`; icon and font licences are in
[THIRD_PARTY.md](THIRD_PARTY.md).

The **Icon** button opens a searchable set of about 1400 icons (search words in all five languages). `tools/build-icons.py` generates the icon
files.

Unsaved designs are kept as a draft in the browser and come back when you return to the page.

## Stock

The **Stock** view shows your rolls and the last 100 prints. After each print (or with the "Read loaded roll" button) the add-on reads the
number of used labels from the roll's RFID tag and subtracts it from the nominal label count. If you correct the number left by hand, it
keeps counting from your value. If the loaded roll is a known one of another type than the design, nothing is printed. Prints on rolls without RFID are logged, but you have to update the number left yourself.

Homebox sync (optional): `homebox_url`, `homebox_token` and `homebox_items` (roll type → Homebox item). The item quantity is set to the
number of non-empty rolls, so **add all your rolls first** and configure the sync afterwards.

With `homebox_url` and `homebox_token` set, the sidebar also has a Homebox search: pick an item or location to get a new label with its name,
asset ID and a QR code linking to it, or tick several (a location's **Contents** button lists the items in it) and print them in one go. Set `homebox_qr_url` if phones reach Homebox at a different address.

When fewer than 20 labels of a type are left, the add-on sends a notification through `notify_service` (default: a persistent notification
in HA; e.g. `notify.mobile_app_phone` for a phone, empty to disable).

## Languages

English, German, French, Spanish and Hungarian. The designer follows the language of your Home Assistant profile (English for any other
language); reload the page after changing it. Translations are in `niimbot_label/static/<language>.json` (the keys are the Hungarian source
texts), and those of the configuration page in `niimbot_label/translations/<language>.yaml`.

## Development

`cd niimbot_label && python3 -m unittest test_server`  
`ble-proxy/resync.test.cjs`: run `npm install @mmote/niimblue-node@1.4.1`, then `node --test`
