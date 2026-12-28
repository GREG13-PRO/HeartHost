import "./own-data";

import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import zlib from "node:zlib";

import { blockName, readGameRules, readWorldInfo } from "../src/servers/anvil";
import { parseReply, ruleName } from "../src/servers/gamerules";
import { mapInfo, regionDirFor } from "../src/servers/map-service";
import { rconCommand } from "../src/servers/rcon";
import { playerFile } from "../src/servers/world-layout";
import { deleteTimeline, listSnapshots, materialiseRegions, takeSnapshot } from "../src/servers/world-timeline";
import { listWorlds } from "../src/servers/worlds";
import type { ServerEntry } from "../src/types";

let dir = "";
before(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), "hearthost-world-"));
});
after(() => fsp.rm(dir, { recursive: true, force: true }));

type Tag = { byte: number } | { int: number } | { long: bigint } | { [key: string]: Tag };

/** Enough of an NBT writer for these files: numbers inside named groups. */
function nbt(root: Record<string, unknown>): Buffer {
  const name = (text: string) => {
    const bytes = Buffer.from(text);
    const length = Buffer.alloc(2);
    length.writeUInt16BE(bytes.length);
    return Buffer.concat([length, bytes]);
  };
  const inside = (group: Record<string, unknown>): Buffer =>
    Buffer.concat([
      ...Object.entries(group).map(([key, raw]) => {
        const value = raw as Tag;
        if ("byte" in value && typeof value.byte === "number") return Buffer.concat([Buffer.from([1]), name(key), Buffer.from([value.byte])]);
        if ("int" in value && typeof value.int === "number") {
          const four = Buffer.alloc(4);
          four.writeInt32BE(value.int);
          return Buffer.concat([Buffer.from([3]), name(key), four]);
        }
        if ("long" in value && typeof value.long === "bigint") {
          const eight = Buffer.alloc(8);
          eight.writeBigInt64BE(value.long);
          return Buffer.concat([Buffer.from([4]), name(key), eight]);
        }
        return Buffer.concat([Buffer.from([10]), name(key), inside(value as Record<string, unknown>)]);
      }),
      Buffer.from([0]),
    ]);
  return zlib.gzipSync(Buffer.concat([Buffer.from([10]), name(""), inside(root)]));
}

function server(id: string, files: Record<string, Buffer | string>, level = "world"): ServerEntry {
  const folder = path.join(dir, id);
  for (const [rel, content] of Object.entries({ "server.properties": `level-name=${level}\n`, ...files })) {
    fs.mkdirSync(path.dirname(path.join(folder, rel)), { recursive: true });
    fs.writeFileSync(path.join(folder, rel), content);
  }
  return {
    id,
    name: id,
    folder,
    startScript: "start.bat",
    screenName: id,
    stopCommand: "stop",
    rcon: { enabled: false, host: "127.0.0.1", port: 25575, password: "" },
  } as ServerEntry;
}

const D = "dimensions/minecraft";
const modern = () =>
  server("modern", {
    "world/level.dat": nbt({ Data: { LastPlayed: { long: 5n } } }),
    [`world/${D}/overworld/region/r.0.0.mca`]: "a",
    [`world/${D}/the_nether/region/r.0.-1.mca`]: "b",
    [`world/${D}/overworld/data/minecraft/game_rules.dat`]: nbt({
      data: { "minecraft:advance_time": { byte: 1 }, "minecraft:random_tick_speed": { int: 3 } },
    }),
    [`world/${D}/overworld/data/minecraft/world_gen_settings.dat`]: nbt({ data: { seed: { long: 201085678n } } }),
    "world/players/data/u.dat": "x",
    "world/players/stats/u.json": "{}",
  });

test("a Minecraft 26 world is found in its new places", async () => {
  const entry = modern();
  const info = await mapInfo(entry);
  assert.deepEqual(info.dimensions.map((d) => [d.id, d.regions]), [
    ["overworld", [{ x: 0, z: 0 }]],
    ["nether", [{ x: 0, z: -1 }]],
  ]);
  const level = path.join(entry.folder, "world", "level.dat");
  assert.equal((await readWorldInfo(level))?.seed, "201085678");
  assert.deepEqual(readGameRules(level), [
    { name: "advance_time", value: "true", type: "bool" },
    { name: "random_tick_speed", value: "3", type: "int" },
  ]);
  assert.equal(ruleName(entry, "advance_time", "doDaylightCycle"), "advance_time");
  const [world] = await listWorlds(entry);
  assert.deepEqual([world.hasNether, world.hasEnd], [true, false]);
  assert.ok(playerFile(path.join(entry.folder, "world"), "data", "u.dat"));
  assert.ok(playerFile(path.join(entry.folder, "world"), "stats", "u.json"));
});

test("the older layouts still work, under the world's own name too", async () => {
  const vanilla = server("vanilla", {
    "home/level.dat": nbt({ Data: { RandomSeed: { long: 7n }, GameRules: {} } }),
    "home/region/r.1.2.mca": "a",
    "home/DIM-1/region/r.0.0.mca": "b",
    "home/playerdata/u.dat": "x",
  }, "home");
  assert.deepEqual((await mapInfo(vanilla)).dimensions.map((d) => d.id), ["overworld", "nether"]);
  assert.equal((await readWorldInfo(path.join(vanilla.folder, "home", "level.dat")))?.seed, "7");
  assert.ok(playerFile(path.join(vanilla.folder, "home"), "data", "u.dat"));
  assert.equal(playerFile(path.join(vanilla.folder, "home"), "stats", "u.json"), null);

  const bukkit = server("bukkit", { "world/region/r.0.0.mca": "a", "world_the_end/DIM1/region/r.0.0.mca": "c" });
  assert.equal(regionDirFor(bukkit, "end"), path.join(bukkit.folder, "world_the_end/DIM1/region"));
  assert.equal(regionDirFor(bukkit, "nether"), null);
});

test("the time machine can show an earlier world in both layouts", async () => {
  for (const entry of [modern(), server("old", { "world/region/r.0.0.mca": "a", "world/DIM-1/region/r.0.-1.mca": "b" })]) {
    await takeSnapshot(entry);
    const [snapshot] = await listSnapshots(entry);
    const over = await materialiseRegions(entry, snapshot.id, "overworld");
    const nether = await materialiseRegions(entry, snapshot.id, "nether");
    assert.deepEqual(fs.readdirSync(over!), ["r.0.0.mca"]);
    assert.equal(fs.readFileSync(path.join(over!, "r.0.0.mca"), "utf-8"), "a");
    assert.deepEqual(fs.readdirSync(nether!), ["r.0.-1.mca"]);
    assert.equal(await materialiseRegions(entry, snapshot.id, "end"), null);
    await deleteTimeline(entry);
  }
});

test("blocks are read in the old and the new way of naming them", () => {
  for (const [entry, name] of [
    [{ Name: "minecraft:stone" }, "stone"],
    ["minecraft:stone", "stone"],
    [{ "": "minecraft:dirt" }, "dirt"],
    [{ id: "minecraft:lava", properties: { level: "2" } }, "lava"],
    [{}, "air"],
  ] as const) {
    assert.equal(blockName(entry as never), name);
  }
});

test("both wordings of a game rule answer are understood", () => {
  assert.equal(parseReply("Gamerule keepInventory is currently set to: true"), "true");
  assert.equal(parseReply("Game rule random_tick_speed is currently set to 3"), "3");
  assert.equal(parseReply("Incorrect argument for command\ngamerule doDaylightCycle<--[HERE]"), null);
});

test("a server that drops the connection does not take the program with it", async () => {
  const fake = net.createServer((socket) => {
    socket.on("error", () => undefined);
    let signedIn = false;
    socket.on("data", (packet) => {
      if (signedIn) return void socket.resetAndDestroy();
      signedIn = true;
      const answer = Buffer.alloc(14);
      answer.writeInt32LE(10, 0);
      answer.writeInt32LE(packet.readInt32LE(4), 4);
      answer.writeInt32LE(2, 8);
      socket.write(answer);
    });
  });
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
  const { port } = fake.address() as net.AddressInfo;
  const entry = { rcon: { enabled: true, host: "127.0.0.1", port, password: "x" } } as ServerEntry;
  await assert.rejects(rconCommand(entry, "list"));
  fake.close();
});
