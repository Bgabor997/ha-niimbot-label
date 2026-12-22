#!/bin/bash
# BLE proxy (niimblue-node szerver) telepítése Raspberry Pi-re. Futtatás rootként a Pi-n:
#   ./install.sh <Home Assistant IP>
set -euo pipefail
ha_ip=${1:?Használat: install.sh <Home Assistant IP>}
[[ $ha_ip =~ ^[0-9.]+$ ]] || { echo "Hibás IP: $ha_ip" >&2; exit 1; }

[[ $(uname -m) == aarch64 ]] || { echo "64 bites Raspberry Pi OS kell" >&2; exit 1; }
command -v hciconfig >/dev/null && command -v rfkill >/dev/null || apt-get install -y --no-install-recommends bluez rfkill

# Hivatalos Node csomag: a Debian npm 360+ csomagot húzna be.
dir=/opt/niimbot-ble node=node-v24.24.0-linux-arm64
mkdir -p "$dir"
curl -fsSL "https://nodejs.org/dist/v24.24.0/$node.tar.gz" -o "$dir/node.tar.gz"
echo "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8  $dir/node.tar.gz" | sha256sum -c
tar xzf "$dir/node.tar.gz" -C "$dir"
rm "$dir/node.tar.gz"
PATH="$dir/$node/bin:$PATH" npm install --prefix "$dir" --omit=dev --no-audit --no-fund @mmote/niimblue-node@1.4.1

install -m 644 "$(dirname "$0")/resync.cjs" "$dir/"

# A szervernek nincs jelszava, ezért a systemd csak a HA-t engedi hozzá.
cat > /etc/systemd/system/niimbot-ble.service <<UNIT
[Unit]
Description=Niimbot BLE proxy
After=network-online.target bluetooth.service
Wants=network-online.target bluetooth.service

[Service]
ExecStartPre=/usr/sbin/rfkill unblock bluetooth
ExecStartPre=/usr/bin/hciconfig hci0 up
ExecStart=$dir/$node/bin/node --require $dir/resync.cjs $dir/node_modules/@mmote/niimblue-node/cli.mjs server -h 0.0.0.0 -p 5000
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
