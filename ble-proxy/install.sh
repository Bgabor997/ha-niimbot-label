#!/bin/bash
# BLE proxy (niimblue-node szerver) telepítése Raspberry Pi-re. Futtatás rootként a Pi-n:
#   ./install.sh <Home Assistant IP>
set -euo pipefail
ha_ip=${1:?Használat: install.sh <Home Assistant IP>}
[[ $ha_ip =~ ^[0-9.]+$ ]] || { echo "Hibás IP: $ha_ip" >&2; exit 1; }

apt-get install -y --no-install-recommends nodejs npm bluez
npm install --prefix /opt/niimbot-ble @mmote/niimblue-node@1.4.1

# A szervernek nincs jelszava, ezért a systemd csak a HA-t engedi hozzá.
cat > /etc/systemd/system/niimbot-ble.service <<UNIT
[Unit]
Description=Niimbot BLE proxy
After=network-online.target bluetooth.service
Wants=network-online.target bluetooth.service

[Service]
ExecStartPre=/usr/bin/hciconfig hci0 up
ExecStart=/opt/niimbot-ble/node_modules/.bin/niimblue-cli server -h 0.0.0.0 -p 5000
IPAddressDeny=any
IPAddressAllow=localhost $ha_ip
Restart=always
RestartSec=10
MemoryMax=200M

[Install]
WantedBy=multi-user.target
UNIT
systemctl unmask bluetooth.service
systemctl daemon-reload
systemctl enable bluetooth.service niimbot-ble.service

config=/boot/firmware/config.txt
if grep -q '^dtoverlay=disable-bt' "$config"; then
  cp "$config" "$config.pre-niimbot"
  sed -i 's/^dtoverlay=disable-bt/#&/' "$config"
  echo "A Bluetooth be lett kapcsolva a $config fájlban: indítsd újra a Pi-t."
else
  systemctl restart bluetooth.service niimbot-ble.service
fi
