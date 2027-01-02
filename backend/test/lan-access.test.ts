// First: gives this file a data folder of its own, before anything reads where it is.
import { dataDir } from "./own-data";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { after, test } from "node:test";

import { listenOn, sameNetwork } from "../src/lan-access";

after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

/** What comes back, or null when the line is cut without an answer. */
const ask = (port: number) =>
  new Promise<string | null>((resolve) => {
    http
      .get({ host: "127.0.0.1", port, agent: false }, (res) => res.on("data", (data) => resolve(String(data))))
      .on("error", () => resolve(null));
  });

test("only computers of the same network count as neighbours", () => {
  assert.ok(sameNetwork("192.168.64.21", "192.168.64.22", "255.255.255.0"));
  assert.ok(sameNetwork("192.168.64.21", "::ffff:192.168.64.22", "255.255.255.0"));
  assert.ok(sameNetwork("10.1.2.3", "10.1.3.3", "255.255.254.0"));
  assert.ok(!sameNetwork("192.168.64.21", "192.168.65.22", "255.255.255.0"));
  assert.ok(!sameNetwork("192.168.64.21", "8.8.8.8", "255.255.255.0"));
  assert.ok(!sameNetwork("192.168.64.21", "fe80::1", "255.255.255.0"));
  assert.ok(!sameNetwork("192.168.64.21", "", "255.255.255.0"));
});

test("the panel answers neighbours, nobody else, and nobody once it is closed", async () => {
  const port = await freePort();
  let allowed = true;
  const door = await listenOn((_req, res) => res.end("panel"), "127.0.0.1", port, () => allowed);
  assert.equal(await ask(port), "panel");
  allowed = false;
  assert.equal(await ask(port), null);

  allowed = true;
  const socket = net.connect(port, "127.0.0.1").on("error", () => undefined);
  await new Promise((resolve) => socket.once("connect", resolve));
  const cut = new Promise((resolve) => socket.once("close", resolve));
  assert.equal(await ask(port), "panel");
  await door.close();
  await cut;
  assert.equal(await ask(port), null);
});
