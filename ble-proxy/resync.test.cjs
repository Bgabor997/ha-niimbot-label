// A telepített node_modules mellől: node --test resync.test.cjs
const test = require("node:test");
const assert = require("node:assert");
const { NiimbotAbstractClient, NiimbotNodeBleClient, NiimbotPacket } = require("@mmote/niimbluelib");
let device; // a rádió helyett: ezt találja meg a keresés; foglalt (links > 0) nyomtató nem látszik
NiimbotNodeBleClient.prototype.getDevice = async () => { if (!device || device.links) throw new Error("Device not found"); return device; };
require("node:child_process").execFile = (cmd, args, opts, done) => { // hcitool helyett
  if (args[0] === "ledc") { assert.equal(args[1], "64"); device.links--; }
  done(null, "Connections:\n\t< LE 11:22:33:44:55:66 handle 65 state 1 lm CENTRAL \n" + (device?.links ? "\t< LE AA:BB:CC:DD:EE:01 handle 64 state 1 lm CENTRAL \n" : ""));
};
const address = "aa:bb:cc:dd:ee:01";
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

// failures: ennyi csatlakozás hibázik a kapcsolat felépülése után
function peripheral(failures) {
  const channel = { properties: ["notify", "writeWithoutResponse"], on() {}, async subscribeAsync() {} };
  return {
    links: 0, connects: 0, on() {},
    async connectAsync() { this.links++; this.connects++; },
    async discoverServicesAsync() {
      if (this.connects <= failures) throw new Error("szolgáltatáshiba");
      return [{ uuid: "e7810a71", discoverCharacteristicsAsync: async () => [channel] }];
    },
  };
}

test("csatlakozási hiba után bont és újrapróbálja", async () => {
  const c = new NiimbotNodeBleClient();
  device = peripheral(1);
  await c.connectToDevice(address);
  assert.deepEqual([device.links, device.connects, c.isConnected()], [1, 2, true]);
});
test("tartós hibánál sem marad foglalt a nyomtató", async () => {
  const c = new NiimbotNodeBleClient();
  device = peripheral(9);
  await assert.rejects(c.connectToDevice(address), /szolgáltatáshiba/);
  assert.deepEqual([device.links, device.connects, c.isConnected()], [0, 3, false]);
});
test("korábbról beragadt kapcsolatot is bont", async () => {
  const c = new NiimbotNodeBleClient();
  device = peripheral(0);
  device.links = 1;
  await c.connectToDevice(address);
  assert.deepEqual([device.links, device.connects, c.isConnected()], [1, 1, true]);
});
test("nem található nyomtatónál nincs újrapróbálás", async () => {
  device = undefined;
  await assert.rejects(new NiimbotNodeBleClient().connectToDevice(address), /not found/);
});
