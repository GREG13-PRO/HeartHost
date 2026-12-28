// First: gives this file a data folder of its own, before anything reads where it is.
import { dataDir } from "./own-data";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { after, test } from "node:test";
import express from "express";

import { bedrock, newerFirst, newestDownload, readLine, settingsOf } from "../src/games/bedrock";
import { emptyState, portsText } from "../src/games/game";
import { freePort as gamePort } from "../src/games/game-files";
import { readAccessLists, setWhitelistEnforced } from "../src/servers/access-manager";
import { readListing } from "../src/servers/bedrock-door";
import { assertCrossplay, canCrossplay, crossplayOptions } from "../src/servers/crossplay";
import { allowFromPhone, floodgateName, floodgateUuid, GAMERTAG_RE } from "../src/servers/phone-players";
import { serverRegistry } from "../src/servers/registry";
import { serversRouter } from "../src/servers/servers.routes";
import { doorPorts, openDoor } from "../src/servers/sleep";
import { findTunnel, tunnelRequests, wanted, wantedForPhones } from "../src/servers/tunnel";
import type { ServerEntry } from "../src/types";

after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = net.createServer().listen(0, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

const own = (port: number): ServerEntry =>
  ({
    id: "bedrock-1",
    game: "minecraft-bedrock",
    name: "Telefonos",
    folder: fs.mkdtempSync(path.join(dataDir, "be-")),
    hosted: { preset: "easy", port },
    rcon: {},
    sleep: { locale: "hu" },
  }) as unknown as ServerEntry;

function both(port: number, phones: number): ServerEntry {
  const folder = fs.mkdtempSync(path.join(dataDir, "both-"));
  fs.writeFileSync(path.join(folder, "server.properties"), `server-port=${port}\nmotd=x\n`);
  return {
    id: "both-1",
    game: "minecraft",
    name: "Közös",
    folder,
    rcon: { enabled: true },
    bedrock: { port: phones },
    sleep: { locale: "hu" },
  } as unknown as ServerEntry;
}

test("only Mojang's own address is taken for the Bedrock server", () => {
  const answer = (downloadUrl: string) => ({ result: { links: [{ downloadType: "serverBedrockWindows", downloadUrl }] } });
  const real = "https://www.minecraft.net/bedrockdedicatedserver/bin-win/bedrock-server-1.26.71.1.zip";
  assert.deepEqual(newestDownload(answer(real)), { url: real, version: "1.26.71.1" });
  assert.equal(newestDownload(answer(real.replace("www.minecraft.net", "minecraft.example"))), null);
  assert.equal(newestDownload(answer(real.replace("1.26", "../1.26"))), null);
  assert.equal(newestDownload(null), null);
  assert.deepEqual(["1.26.9.1", "1.26.71.1", "1.26.71"].sort(newerFirst), ["1.26.71.1", "1.26.71", "1.26.9.1"]);
});

test("the Bedrock server is told its address outside, once there is one", () => {
  const inside = settingsOf("Ati; szervere\n", { preset: "hard", port: 19133 });
  assert.equal(inside["server-name"], "Ati szervere");
  assert.equal(inside["server-public-ip"], "");
  assert.equal(inside["server-udp-ports"], "19133");
  const outside = settingsOf("x", { preset: "hard", port: 19133, publicAddress: "8.8.8.8:4455" });
  assert.equal(outside["server-public-ip"], "8.8.8.8");
  assert.equal(outside["server-udp-ports"], "4455:19133");
  assert.equal(portsText(bedrock.routerPorts!({ preset: "easy", port: 19133 })), "TCP 19133, UDP 19133");
});

test("what the Bedrock server prints says who is in", () => {
  const state = emptyState();
  const say = (text: string) => readLine(state, `[2026-12-28 12:47:14:783 INFO] ${text}`);
  say("Server started.");
  assert.equal(state.ready, true);
  say("Player connected: Kis Pista, xuid: 2535499999999777");
  say("Player connected: Éva#12, xuid: 2535499999999778");
  assert.deepEqual([...state.names.values()], ["Kis Pista", "Éva#12"]);
  say("Player disconnected: Kis Pista, xuid: 2535499999999777, pfid: abc");
  assert.deepEqual([...state.names.values()], ["Éva#12"]);
  assert.equal(state.quitting, false);
  say("Server stop requested.");
  assert.equal(state.quitting, true);
});

const LISTING = { name: "Geyser", level: "x", protocol: 2259, players: 3, maxPlayers: 20 };

test("a server that sleeps is still listed on phones, and wakes for whoever joins", async () => {
  const java = await freePort();
  const phones = await freePort();
  // While it is awake it says what it is.
  const awake = http.createServer((_req, res) => res.end(JSON.stringify(LISTING))).listen(phones, "127.0.0.1");
  await new Promise((resolve) => awake.once("listening", resolve));
  assert.deepEqual(await readListing(phones), LISTING);
  await new Promise((resolve) => awake.close(resolve));
  assert.equal(await readListing(phones), null);

  for (const entry of [own(phones), both(java, phones)]) {
    assert.ok(doorPorts(entry).some(({ protocol, from }) => protocol === "TCP" && from === phones));
    let woken = 0;
    const door = await openDoor(entry, () => woken++);
    try {
      const at = (where: string, method = "GET") => fetch(`http://127.0.0.1:${phones}${where}`, { method, body: method === "POST" ? "offer" : undefined });
      // Nothing was heard from this one before it slept.
      assert.equal((await at("/v1/join")).status, 503);
      assert.equal((await at("/")).status, 404);
      assert.equal((await at("/admin", "POST")).status, 404);
      assert.equal(woken, 0);
      assert.equal((await at("/v1/join/12345", "POST")).status, 503);
      assert.equal(woken, 1);
    } finally {
      await door.close();
    }
  }
});

test("phone players get onto the list of either kind of server", async () => {
  assert.equal(floodgateUuid(2535499999999777n), "00000000-0000-0000-0009-020618d3f721");
  assert.equal(floodgateName("Kis Pista"), ".Kis_Pista");
  assert.equal(floodgateName("Egy Nagyon Hosszu Nev").length, 16);
  for (const name of ["Kis Pista", "Éva#1234", "x"]) assert.match(name, GAMERTAG_RE);
  for (const name of ['a" stop', "a\nstop", " x", "-x", ""]) assert.doesNotMatch(name, GAMERTAG_RE);

  const mine = own(19132);
  assert.equal(await allowFromPhone(mine, "Kis Pista", true), true);
  assert.equal(await allowFromPhone(mine, "kis pista", true), true);
  assert.deepEqual((await readAccessLists(mine)).whitelist.map(({ name }) => name), ["kis pista"]);
  assert.equal((await readAccessLists(mine)).whitelistEnforced, true);
  await allowFromPhone(mine, "Kis Pista", false);
  assert.deepEqual((await readAccessLists(mine)).whitelist, []);
  fs.writeFileSync(path.join(mine.folder, "program", "server.properties"), "allow-list=true\n");
  setWhitelistEnforced(mine, false);
  assert.equal((await readAccessLists(mine)).whitelistEnforced, false);

  // Seen here before, so nobody has to be asked who it is.
  const shared = both(25565, 19132);
  const uuid = floodgateUuid(2535499999999777n);
  fs.writeFileSync(path.join(shared.folder, "usercache.json"), JSON.stringify([{ name: ".Kis_Pista", uuid }]));
  fs.writeFileSync(path.join(shared.folder, "whitelist.json"), JSON.stringify([{ name: "Steve", uuid: "s" }]));
  assert.equal(await allowFromPhone(shared, "Kis Pista", true), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(shared.folder, "whitelist.json"), "utf-8")), [
    { name: "Steve", uuid: "s" },
    { uuid, name: ".Kis_Pista" },
  ]);
  await allowFromPhone(shared, ".Kis_Pista", false);
  assert.deepEqual((await readAccessLists(shared)).whitelist.map(({ name }) => name), ["Steve"]);
});

test("the list of a Bedrock server can be reached, that of a game without one cannot", async () => {
  const app = express().use((req, _res, next) => {
    req.user = { isAdmin: true } as typeof req.user;
    next();
  }, serversRouter);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const ask = async (game: "minecraft-bedrock" | "valheim", what: string) => {
    const { id } = serverRegistry.createHosted(game, game, own(19132).folder, own(19132).hosted!);
    return (await fetch(`http://127.0.0.1:${(server.address() as net.AddressInfo).port}/${id}${what}`)).status;
  };
  try {
    assert.equal(await ask("minecraft-bedrock", "/access"), 200);
    assert.equal(await ask("valheim", "/access"), 400);
    assert.equal(await ask("minecraft-bedrock", "/properties"), 400);
  } finally {
    server.close();
  }
});

test("only a Paper or Purpur server lets phones in", async () => {
  assert.ok(canCrossplay("paper") && canCrossplay("purpur") && !canCrossplay("vanilla") && !canCrossplay("fabric"));
  await assert.rejects(assertCrossplay("vanilla", "1.21.11"), /Paper vagy Purpur/);
  assert.equal(crossplayOptions({ port: 19140 }), "-DgeyserUdpPort=19140");
  assert.equal(
    crossplayOptions({ port: 19140, publicAddress: "8.8.8.8:4455" }, "192.168.1.5"),
    "-DgeyserUdpPort=19140 -DgeyserAdvertiseAddresses=8.8.8.8:4455,192.168.1.5"
  );
});

test("phones get a tunnel of their own, for both halves of the way in", async () => {
  const shared = both(25565, 19140);
  assert.equal(wantedForPhones(own(19132)), null);
  assert.equal(wanted(shared)?.type, "minecraft-java");
  const phones = wantedForPhones(shared)!;
  assert.deepEqual([phones.type, phones.protocol, phones.port], ["nethernet-with-signaling", "both", 19140]);
  assert.equal(wanted(own(19132))?.announces, true);

  const [[endpoint, body]] = tunnelRequests(phones, "agent");
  assert.equal(endpoint, "/v1/tunnels/create");
  assert.deepEqual((body as { protocol: unknown }).protocol, { type: "tunnel-type", details: "nethernet-with-signaling" });

  const tunnel = (type: string, port: string, portType: string) => ({
    display_address: "a.example:1",
    tunnel_type: type,
    port_type: portType,
    disabled_reason: null,
    agent_config: { fields: [{ name: "local_port", value: port }] },
  });
  const java = tunnel("minecraft-java", "25565", "tcp");
  const mobile = tunnel("nethernet-with-signaling", "19140", "both");
  assert.equal(findTunnel([java, mobile], phones), mobile);
  assert.equal(findTunnel([mobile, java], wanted(shared)!), java);
  assert.equal(findTunnel([java, tunnel("minecraft-bedrock", "19140", "udp")], phones), undefined);
});

test("two servers do not get the same port for phones", async () => {
  assert.equal(await gamePort(19132, 1, [both(25565, 19132), own(19133)], async () => true), 19134);
});
