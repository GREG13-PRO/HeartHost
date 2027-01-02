// First: gives this file a data folder of its own, before anything reads where it is.
import { dataDir } from "./own-data";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

import { serverRegistry } from "../src/servers/registry";
import { stopAllTunnels, stopTunnel, tunnelRound, tunnelState, unwantedTunnels, type Tunnel } from "../src/servers/tunnel";
import type { ServerEntry } from "../src/types";

after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const entries = ["a", "b"].map((id) => ({ id, game: "minecraft", name: id, folder: dataDir }) as unknown as ServerEntry);
serverRegistry.get = (id) => entries.find((entry) => entry.id === id);
serverRegistry.setPublicAddress = () => entries[0];

const home = path.join(dataDir, "tunnel");
const servers = new Set<string>();
const connected: string[] = [];
let agent = false;
let clock = 1_000_000;

/** One look, this many seconds after the last one. */
async function round(seconds = 3) {
  clock += seconds * 1000;
  await tunnelRound(clock, {
    isUp: async (entry) => servers.has(entry.id),
    connect: async (entry) => {
      agent = true;
      connected.push(entry.id);
    },
    running: () => agent,
    stop: async () => void (agent = false),
  });
}

beforeEach(async () => {
  await stopAllTunnels();
  servers.clear();
  connected.length = 0;
  agent = false;
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, "secret.toml"), 'secret_key = "00"\n');
  fs.writeFileSync(path.join(home, "enabled.json"), '["a","b"]');
});

test("the agent stops with the last server it is for, and comes back with it", async () => {
  await round();
  assert.equal(agent, false, "nothing runs for servers that do not");
  assert.equal(tunnelState("a").paused, true);

  servers.add("a").add("b");
  await round();
  await round();
  assert.deepEqual(connected, ["a", "b"], "once each");
  assert.equal(tunnelState("a").paused, false);

  servers.delete("a");
  await round(60);
  assert.equal(agent, true, "the other one still needs it");
  assert.equal(tunnelState("a").paused, true);

  servers.delete("b");
  await round();
  await round();
  await round();
  assert.equal(agent, false);

  servers.add("b");
  await round();
  assert.equal(agent, true);
  assert.deepEqual(connected, ["a", "b", "b"]);
});

test("a restart does not throw the agent out", async () => {
  servers.add("a");
  await round();
  servers.clear();
  await round();
  servers.add("a");
  await round();
  assert.equal(agent, true);
});

test("nothing starts for a server nobody switched it on for", async () => {
  fs.writeFileSync(path.join(home, "enabled.json"), '["b"]');
  servers.add("a");
  await round();
  assert.equal(agent, false);
  assert.equal(tunnelState("a").paused, false);
});

const tunnels = [
  { id: "t-a", tunnel_type: null, port_type: "udp", agent_config: { fields: [{ name: "local_port", value: "9001" }] } },
  { id: "t-b", tunnel_type: null, port_type: "udp", agent_config: { fields: [{ name: "local_port", value: "9002" }] } },
] as unknown as Tunnel[];
const teamspeak = (id: string, port: number) => ({ id, game: "teamspeak", name: id, folder: dataDir, hosted: { port } }) as unknown as ServerEntry;

test("a tunnel two servers take turns on stays while one of them wants it", () => {
  const [a, b, sameAsB] = [teamspeak("a", 9001), teamspeak("b", 9002), teamspeak("c", 9002)];
  assert.deepEqual(unwantedTunnels(tunnels, [a, b, sameAsB], ["b"]), { a: "t-a" });
  assert.deepEqual(unwantedTunnels(tunnels, [a, b], ["a", "b"]), {});
});

test("switching off one address leaves the other, or closes both if it cannot", async (t) => {
  serverRegistry.list = () => [teamspeak("a", 9001), teamspeak("b", 9002)];
  const sent: unknown[] = [];
  let refuse = false;
  t.mock.method(globalThis, "fetch", async (url: string, init: { body: string }) => {
    if (url.endsWith("/rundata")) return Response.json({ status: "success", data: { agent_id: "x", tunnels, pending: [] } });
    sent.push([new URL(url).pathname, JSON.parse(init.body)]);
    return Response.json(refuse ? { status: "error", data: { type: "auth", message: "" } } : { status: "success", data: null });
  });
  const enabled = () => {
    const file = path.join(home, "enabled.json");
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")) : [];
  };

  await stopTunnel("a");
  assert.deepEqual(sent, [["/tunnels/enable", { tunnel_id: "t-a", enabled: false }]]);
  assert.deepEqual(enabled(), ["b"]);

  fs.writeFileSync(path.join(home, "enabled.json"), '["a","b"]');
  fs.rmSync(path.join(home, "off.json"));
  refuse = true;
  await assert.rejects(stopTunnel("a"));
  assert.deepEqual(enabled(), []);
});
