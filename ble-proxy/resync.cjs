// Pótlás a niimbluelib-hez (0.47–0.50): egy csonkán érkezett BLE-válasz a puffer elején ragad, és onnantól a kapcsolat
// minden válasza elvész ("Invalid tail", majd "Timeout waiting response"). Itt a hibás darabot eldobjuk a következő fejlécig.
// Betöltés: node --require resync.cjs …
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

// Ha a csatlakozás a BLE-kapcsolat felépülése után hibázik, a könyvtár nem bontja a kapcsolatot: a nyomtató foglalt marad,
// és többé nem található meg. Itt bontjuk, és egyszer újrapróbáljuk.
const { getDevice, connectToDevice } = NiimbotNodeBleClient.prototype;
if (typeof getDevice !== "function" || typeof connectToDevice !== "function") throw new Error("A niimbluelib megváltozott, a resync.cjs felülvizsgálatra szorul");

NiimbotNodeBleClient.prototype.getDevice = async function (...args) {
  this.found = undefined;
  return (this.found = await getDevice.apply(this, args));
};

NiimbotNodeBleClient.prototype.connectToDevice = async function (...args) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await connectToDevice.apply(this, args);
    } catch (e) {
      if (!this.found) throw e; // nem látszik a nyomtató, nincs mit bontani
      console.warn(`Csatlakozási hiba (${attempt}/2), a kapcsolat bontása: ${e}`);
      let timer;
      const timeout = new Promise((resolve) => { timer = setTimeout(resolve, 3000); });
      await Promise.race([this.found.disconnectAsync().catch((err) => console.warn(`Bontási hiba: ${err}`)), timeout]);
      clearTimeout(timer);
      if (attempt === 2) throw e;
    }
  }
};
