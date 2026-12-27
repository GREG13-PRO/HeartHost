// First: gives this file a data folder of its own, before anything reads where it is.
import { dataDir } from "./own-data";
import assert from "node:assert/strict";
import dgram from "node:dgram";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { after, test } from "node:test";

import { turnAway } from "../src/games/terraria";
import { canSleep, mcString, openDoor, packet, varInt } from "../src/servers/sleep";
import { knownLocale, sleepText } from "../src/servers/sleep-texts";
import type { ServerEntry } from "../src/types";

after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = net.createServer().listen(0, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });

/** Says something, and gives back all that is answered until the line is cut. */
const say = (port: number, ...parts: Buffer[]) =>
  new Promise<Buffer>((resolve) => {
    const got: Buffer[] = [];
    const socket = net.connect(port, "127.0.0.1", () => parts.forEach((part) => socket.write(part)));
    socket.on("data", (data) => got.push(data)).on("error", () => undefined);
    socket.on("close", () => resolve(Buffer.concat(got)));
    setTimeout(() => socket.destroy(), 1500).unref();
  });

function minecraft(port: number, more = ""): ServerEntry {
  const folder = fs.mkdtempSync(path.join(dataDir, "mc-"));
  fs.writeFileSync(path.join(folder, "server.properties"), `server-port=${port}\nmotd=Árvíz\nmax-players=7\n${more}`);
  return { id: "a", game: "minecraft", name: "x", folder, rcon: { enabled: true }, sleep: { locale: "hu" } } as unknown as ServerEntry;
}

async function atDoor(entry: ServerEntry, work: (woken: () => number) => Promise<void>) {
  let times = 0;
  const door = await openDoor(entry, () => times++);
  try {
    await work(() => times);
  } finally {
    await door.close();
  }
}

test("a sleeping Minecraft server is listed without waking, and wakes for whoever joins", async () => {
  const port = await freePort();
  const hello = (next: number) =>
    packet(0, varInt(770), mcString("localhost"), Buffer.from([0x63, 0xdd]), varInt(next));
  await atDoor(minecraft(port), async (woken) => {
    const listed = await say(port, Buffer.concat([hello(1), packet(0)]), packet(1, Buffer.alloc(8, 5)));
    const text = listed.toString("utf-8");
    assert.match(text, /"max":7,"online":0/);
    assert.match(text, /"protocol":770/);
    assert.match(text, /Árvíz.*Alszik/);
    assert.ok(listed.subarray(-10).equals(packet(1, Buffer.alloc(8, 5))), "the ping comes back as it was");
    assert.equal(woken(), 0);

    for (const junk of ["GET / HTTP/1.1\r\n\r\n", "\xfe\x01", "\x00\x00\x00"]) {
      await say(port, Buffer.from(junk, "latin1"));
    }
    assert.equal(woken(), 0);

    const joining = Buffer.concat([hello(2), packet(0, mcString("Pista"), Buffer.alloc(16))]);
    // It may arrive in pieces.
    const answer = await say(port, joining.subarray(0, 5), joining.subarray(5));
    assert.match(answer.toString("utf-8"), /A szerver aludt/);
    assert.equal(woken(), 1);
  });
  // Free again, for the server itself.
  await atDoor(minecraft(port), async () => undefined);
});

test("somebody who is not on the list does not wake it", async () => {
  const port = await freePort();
  const entry = minecraft(port, "white-list=true\n");
  const join = (name: string) =>
    Buffer.concat([packet(0, varInt(770), mcString("h"), Buffer.alloc(2), varInt(2)), packet(0, mcString(name))]);
  await atDoor(entry, async (woken) => {
    assert.match((await say(port, join("Idegen"))).toString("utf-8"), /Nem vagy rajta/);
    assert.equal(woken(), 0);
    // Invited while it sleeps.
    fs.writeFileSync(path.join(entry.folder, "whitelist.json"), '[{"name":"Pista"}]');
    await say(port, join("pista"));
    assert.equal(woken(), 1);
  });
});

test("a sleeping Terraria server wakes for the game and for nothing else", async () => {
  const port = await freePort();
  const entry = { id: "b", game: "terraria", name: "x", folder: dataDir, hosted: { port }, sleep: { locale: "hu" } } as unknown as ServerEntry;
  await atDoor(entry, async (woken) => {
    await say(port, Buffer.from("GET / HTTP/1.1\r\n\r\n"));
    assert.equal(woken(), 0);
    const hello = Buffer.concat([Buffer.from([15, 0, 1, 11]), Buffer.from("Terraria318")]);
    const answer = await say(port, hello);
    assert.equal(answer.readUInt16LE(0), answer.length);
    assert.equal(answer[2], 2);
    assert.equal(answer[4], answer.length - 5);
    assert.match(answer.toString("utf-8", 5), /^A szerver aludt/);
    assert.equal(woken(), 1);
  });
  assert.equal(turnAway("é".repeat(200))[4], 127);
});

test("over UDP it takes somebody who keeps trying, and lists of servers do not count", async () => {
  const port = await freePort();
  const entry = { id: "c", game: "palworld", name: "x", folder: dataDir, hosted: { port } } as unknown as ServerEntry;
  await atDoor(entry, async (woken) => {
    const socket = dgram.createSocket("udp4");
    const send = async (data: Buffer, times: number) => {
      for (let i = 0; i < times; i++) await new Promise((done) => socket.send(data, port, "127.0.0.1", done));
      await new Promise((done) => setTimeout(done, 150));
    };
    await send(Buffer.from("\xff\xff\xff\xffTSource Engine Query\0", "latin1"), 6);
    await send(Buffer.from([1, 2, 3]), 2);
    assert.equal(woken(), 0);
    await send(Buffer.from([1, 2, 3]), 1);
    assert.equal(woken(), 1);
    socket.close();
  });
});

test("only a server that can be seen to be empty may sleep", async () => {
  const entry = minecraft(25565);
  assert.equal(canSleep(entry), true);
  assert.equal(canSleep({ ...entry, rcon: { ...entry.rcon, enabled: false } }), false);
  assert.equal(canSleep({ ...entry, folder: path.join(dataDir, "nothing") }), false);
  for (const game of ["valheim", "core-keeper", "teamspeak", "farming-25"]) {
    assert.equal(canSleep({ ...entry, game, hosted: { preset: "", port: 5 } } as ServerEntry), false, game);
  }
  assert.equal(knownLocale("constructor"), "en");
  assert.match(sleepText("de").asleep, /Schläft/);
});
