// Pótlás a niimbluelib-hez (0.47–0.50): egy csonkán érkezett BLE-válasz a puffer elején ragad, és onnantól a kapcsolat
// minden válasza elvész ("Invalid tail", majd "Timeout waiting response"). Itt a hibás darabot eldobjuk a következő fejlécig.
// Betöltés: node --require resync.cjs …
const childProcess = require("node:child_process");
const { NiimbotAbstractClient, NiimbotNodeBleClient } = require("@mmote/niimbluelib");

const original = NiimbotAbstractClient.prototype.processRawPacket;
if (typeof original !== "function") throw new Error("A niimbluelib megváltozott, a resync.cjs felülvizsgálatra szorul");

NiimbotAbstractClient.prototype.processRawPacket = function (data) {
  original.call(this, data);
  // Csomag: 55 55 parancs hossz adat… ellenőrző aa aa. A feldolgozott puffert az eredeti kód kiüríti.
  let buf = this.packetBuf;
  const end = buf.length > 3 ? buf[3] + 7 : Infinity;
  if (buf.length < end || (buf[end - 2] === 0xaa && buf[end - 1] === 0xaa)) return; // még hiányos, vagy ép
  let next = 2;
  while (next < buf.length && !(buf[next] === 0x55 && (next + 1 === buf.length || buf[next + 1] === 0x55))) next++;
  console.warn(`Csonka válasz eldobva (${next} bájt)`);
  buf = buf.slice(next);
  this.packetBuf = new Uint8Array();
  this.processRawPacket(buf);
};

// Ha a csatlakozás hibázik, a BLE-kapcsolat élve maradhat, akkor is, ha a könyvtár szerint megszakadt (0x3e / "Disconnected 62"):
// a nyomtató foglalt marad, és többé nem található meg. Ezért a rendszer kapcsolatlistája alapján bontjuk, és legfeljebb kétszer újrapróbáljuk.
const { connectToDevice } = NiimbotNodeBleClient.prototype;
if (typeof connectToDevice !== "function") throw new Error("A niimbluelib megváltozott, a resync.cjs felülvizsgálatra szorul");

const hcitool = (...args) => new Promise((resolve) => {
  childProcess.execFile("hcitool", args, { timeout: 5000 }, (err, stdout) => {
    if (err) console.warn(`hcitool hiba: ${err.message}`);
    resolve(stdout || "");
  });
});

async function releaseLinks(address) {
  let released = 0;
  for (const [, addr, handle] of (await hcitool("con")).matchAll(/LE ([0-9A-F:]{17}) handle (\d+)/gi)) {
    if (addr.toLowerCase() !== address.toLowerCase()) continue;
    console.warn(`Beragadt kapcsolat bontása: ${addr} (${handle})`);
    await hcitool("ledc", handle);
    released++;
  }
  return released;
}

NiimbotNodeBleClient.prototype.connectToDevice = async function (address, ...args) {
  let released = 0; // bontás után a nyomtató pár másodpercig nem látszik, ezért olyankor a "not found" sem végleges
  for (let attempt = 1; ; attempt++) {
    try {
      return await connectToDevice.call(this, address, ...args);
    } catch (e) {
      console.warn(`Csatlakozási hiba (${attempt}/3): ${e}`);
      await new Promise((resolve) => setTimeout(resolve, 1000)); // a kapcsolat a hiba után is felépülhet
      released += await releaseLinks(address);
      if (attempt === 3 || (!released && e.message === "Device not found")) throw e;
    }
  }
};
