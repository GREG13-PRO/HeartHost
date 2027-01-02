// First: gives this file a data folder of its own, before anything reads where it is.
import { dataDir } from "./own-data";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

import { serverRegistry } from "../src/servers/registry";
import { stopTunnel, tunnelRound, tunnelState } from "../src/servers/tunnel";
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
  await stopTunnel();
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
