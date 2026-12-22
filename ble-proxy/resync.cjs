// Pótlás a niimbluelib-hez (0.47–0.50): egy csonkán érkezett BLE-válasz a puffer elején ragad, és onnantól a kapcsolat
// minden válasza elvész ("Invalid tail", majd "Timeout waiting response"). Itt a hibás darabot eldobjuk a következő fejlécig.
// Betöltés: node --require resync.cjs …
const { NiimbotAbstractClient } = require("@mmote/niimbluelib");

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
