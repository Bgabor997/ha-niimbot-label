// A telepített node_modules mellől: node --test resync.test.cjs
const test = require("node:test");
const assert = require("node:assert");
const { NiimbotAbstractClient, NiimbotPacket } = require("@mmote/niimbluelib");
const broken = NiimbotAbstractClient.prototype.processRawPacket;
require("./resync.cjs");

class Client extends NiimbotAbstractClient {}
const packet = (cmd, ...data) => new NiimbotPacket(cmd, data).toBytes();
const caps = packet(0xbf, ...Array(30).fill(1)), beat = packet(0xd9, 1, 2, 3), info = packet(0x1b, 0);

function received(chunks, unpatched) {
  const c = new Client(), got = [];
  c.on("packetreceived", (e) => got.push(e.packet.command));
  for (const chunk of chunks) (unpatched ? broken : c.processRawPacket).call(c, chunk);
  return got;
}
const lost = [caps.slice(0, 20), beat, info, beat, info, beat]; // a bf válasz vége elveszett

test("az eredeti könyvtár beragad", () => assert.deepEqual(received(lost, true), []));
test("csonka válasz után a többi megérkezik", () => assert.deepEqual(received(lost).slice(-2), [0x1b, 0xd9]));
test("ép, darabolt és összevont csomagok változatlanok", () => {
  assert.deepEqual(received([beat, caps.slice(0, 20), caps.slice(20), info]), [0xd9, 0xbf, 0x1b]);
  assert.deepEqual(received([new Uint8Array([...beat, ...info])]), [0xd9, 0x1b]);
});
