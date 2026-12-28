import dgram from "node:dgram";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { recordAudit, SYSTEM_ACTOR } from "../audit/audit-log";
import { gameState, hostedGame } from "../games/index";
import type { PortRange } from "../games/game";
import type { ServerEntry } from "../types";
import { greetBedrock, readListing } from "./bedrock-door";
import { isServerRunning, startServer, stopServer } from "./process-manager";
import { readProperties } from "./properties";
import { forgetPlayers, getCachedPlayers, refreshPlayers } from "./rcon-poller";
import { serverRegistry } from "./registry";
import { sleepText } from "./sleep-texts";

/**
 * Servers that go to sleep when nobody is in, and wake when somebody knocks.
 *
 * An empty server holds on to nearly as much memory as a full one, which is
 * most of what a machine with 8 GB has. So it saves and closes, and this program
 * waits on its port in its place. That costs next to nothing, and whoever tries
 * to join is told to come back in a minute while the server starts.
 */

const EMPTY_MS = 10 * 60_000;
const ROUND_MS = 20_000;
/** An answer older than this may be from before somebody came in. */
const FRESH_MS = 45_000;

interface Night {
  /** Null while it is still closing. */
  door: Door | null;
  /** Somebody asked for it before it had even closed. */
  wanted: boolean;
}

const nights = new Map<string, Night>();
const emptySince = new Map<string, number>();

export const isAsleep = (serverId: string): boolean => Boolean(nights.get(serverId)?.door);

const propertiesOf = (entry: ServerEntry) => readProperties(path.join(entry.folder, "server.properties"));

/** Where somebody who wants in would knock. Empty when a server cannot sleep. */
export function doorPorts(entry: ServerEntry): PortRange[] {
  if (entry.game !== "minecraft") {
    const game = hostedGame(entry.game);
    if (game?.joinsOverHttp && entry.hosted?.port) return [{ protocol: "TCP", from: entry.hosted.port }];
    if (!game?.wakesOn || !entry.hosted?.port) return [];
    if (game.routerPorts) return game.routerPorts(entry.hosted);
    return [{ protocol: game.tunnel?.protocol === "udp" ? "UDP" : "TCP", from: entry.hosted.port }];
  }
  // Without RCON nobody can tell that it is empty. A proxy has no such file.
  const port = Number(propertiesOf(entry)["server-port"]);
  if (!entry.rcon.enabled || !(port > 0 && port < 65536)) return [];
  return [{ protocol: "TCP", from: port }, ...(entry.bedrock ? [{ protocol: "TCP" as const, from: entry.bedrock.port }] : [])];
}

/** Where phones ask about it, which is a different conversation. */
const phonePort = (entry: ServerEntry): number | undefined =>
  entry.bedrock?.port ?? (hostedGame(entry.game)?.joinsOverHttp ? entry.hosted?.port : undefined);

/** What the servers last said about themselves to phones. */
const listings = new Map<string, Record<string, unknown>>();

export const canSleep = (entry: ServerEntry): boolean => doorPorts(entry).length > 0;

// ----------------------------------------------------------------- the door

export interface Door {
  close(): Promise<void>;
}

/** What to do with someone who connected: tell them something, and maybe wake. */
export type Greeter = (socket: net.Socket, wake: () => void) => void;

/** This many packets from one place are somebody trying to join, not a stray one. */
const KNOCKS = 3;
const KNOCKING_MS = 15_000;
const STEAM_QUERY = Buffer.from([255, 255, 255, 255]);

function listenUdp(port: number, counts: (data: Buffer) => boolean, wake: () => void): Promise<Door> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    let knocks = new Map<string, number>();
    const forget = setInterval(() => (knocks = new Map()), KNOCKING_MS);
    forget.unref();
    socket.on("message", (data, from) => {
      // Lists of servers ask like this all day long, without anybody joining.
      if (data.subarray(0, 4).equals(STEAM_QUERY) || !counts(data)) return;
      const who = `${from.address}:${from.port}`;
      const times = (knocks.get(who) ?? 0) + 1;
      if (knocks.size < 1000) knocks.set(who, times);
      if (times >= KNOCKS) wake();
    });
    socket.once("error", reject);
    socket.bind(port, () => {
      socket.off("error", reject).on("error", () => undefined);
      resolve({
        close: () =>
          new Promise((done) => {
            clearInterval(forget);
            socket.close(() => done());
          }),
      });
    });
  });
}

function listenTcp(port: number, greet: Greeter, wake: () => void): Promise<Door> {
  return new Promise((resolve, reject) => {
    const inside = new Set<net.Socket>();
    const server = net.createServer((socket) => {
      inside.add(socket);
      socket.on("close", () => inside.delete(socket)).on("error", () => socket.destroy());
      socket.setTimeout(10_000, () => socket.destroy());
      greet(socket, wake);
    });
    server.maxConnections = 50;
    server.once("error", reject);
    server.listen(port, () => {
      server.off("error", reject).on("error", () => undefined);
      resolve({
        close: () =>
          new Promise((done) => {
            server.close(() => done());
            // A moment for the last words to get through, then the port is needed.
            setTimeout(() => inside.forEach((socket) => socket.destroy()), 300);
          }),
      });
    });
  });
}

// ---------------------------------------------------------------- Minecraft

export function varInt(value: number): Buffer {
  const bytes: number[] = [];
  let rest = value >>> 0;
  do {
    bytes.push((rest & 0x7f) | (rest > 0x7f ? 0x80 : 0));
    rest >>>= 7;
  } while (rest > 0);
  return Buffer.from(bytes);
}

/** Null when the bytes end before the number does. */
function readVarInt(data: Buffer, at: number): { value: number; next: number } | null {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const byte = data[at + i];
    if (byte === undefined) return null;
    value |= (byte & 0x7f) << (7 * i);
    if ((byte & 0x80) === 0) return { value, next: at + i + 1 };
  }
  throw new Error("Not a number");
}

export const packet = (id: number, ...body: Buffer[]): Buffer => {
  const all = Buffer.concat([varInt(id), ...body]);
  return Buffer.concat([varInt(all.length), all]);
};
export const mcString = (text: string): Buffer => {
  const bytes = Buffer.from(text, "utf-8");
  return Buffer.concat([varInt(bytes.length), bytes]);
};

function readString(data: Buffer, at: number): { value: string; next: number } {
  const length = readVarInt(data, at);
  if (!length || length.value < 0 || length.next + length.value > data.length) throw new Error("Not a text");
  const next = length.next + length.value;
  return { value: data.toString("utf-8", length.next, next), next };
}

export interface MinecraftDoor {
  motd: string;
  maxPlayers: number;
  asleep: string;
  waking: string;
  /** Asked every time: somebody may have been invited while it slept. */
  mayEnter: (name: string) => boolean;
  refused: string;
}

/**
 * Speaks just enough Minecraft to be listed, and to turn somebody away kindly.
 *
 * Being looked at in the list does not wake it, only trying to join does: the
 * list is refreshed all the time, and strangers scan for servers that way.
 */
export const greetMinecraft =
  (door: MinecraftDoor): Greeter =>
  (socket, wake) => {
    let data: Buffer = Buffer.alloc(0);
    let state: "handshake" | "status" | "login" = "handshake";
    let protocol = 0;

    const one = (body: Buffer) => {
      const id = readVarInt(body, 0);
      if (!id) throw new Error("Empty packet");
      if (state === "handshake") {
        const version = readVarInt(body, id.next);
        if (id.value !== 0 || !version) throw new Error("Not a handshake");
        protocol = version.value;
        const next = readVarInt(body, readString(body, version.next).next + 2)?.value;
        if (next !== 1 && next !== 2 && next !== 3) throw new Error("Not a handshake");
        state = next === 1 ? "status" : "login";
      } else if (state === "status") {
        if (id.value === 1) return void socket.end(packet(1, body.subarray(id.next)));
        const answer = {
          version: { name: "Hearthost", protocol },
          players: { max: door.maxPlayers, online: 0 },
          description: { text: `${door.motd.split("\n")[0]}\n§7${door.asleep}` },
        };
        socket.write(packet(0, mcString(JSON.stringify(answer))));
      } else {
        const name = readString(body, id.next).value;
        const welcome = door.mayEnter(name);
        socket.end(packet(0, mcString(JSON.stringify({ text: welcome ? door.waking : door.refused }))));
        if (welcome) wake();
      }
    };

    socket.on("data", (chunk: Buffer) => {
      data = Buffer.concat([data, chunk]);
      try {
        for (;;) {
          const length = readVarInt(data, 0);
          if (!length) return;
          if (length.value <= 0 || length.value > 4096) throw new Error("Not Minecraft");
          const end = length.next + length.value;
          if (data.length < end) return;
          const body = data.subarray(length.next, end);
          data = data.subarray(end);
          one(body);
          if (socket.writableEnded) return;
        }
      } catch {
        socket.destroy();
      }
    });
  };

/** Goes by the server's own list, where it has one. */
function isInvited(entry: ServerEntry, name: string): boolean {
  if (propertiesOf(entry)["white-list"] !== "true") return true;
  return ["whitelist.json", "ops.json"].some((file) => {
    try {
      const people = JSON.parse(fs.readFileSync(path.join(entry.folder, file), "utf-8")) as { name?: string }[];
      return people.some((person) => person.name?.toLowerCase() === name.toLowerCase());
    } catch {
      return false;
    }
  });
}

function minecraftDoor(entry: ServerEntry): MinecraftDoor {
  const properties = propertiesOf(entry);
  const text = sleepText(entry.sleep?.locale);
  return {
    motd: properties.motd || entry.name,
    maxPlayers: Number(properties["max-players"]) || 20,
    asleep: text.asleep,
    waking: text.waking,
    mayEnter: (name) => isInvited(entry, name),
    refused: text.refused,
  };
}

// ------------------------------------------------------- to sleep and awake

export async function openDoor(entry: ServerEntry, wake: () => void): Promise<Door> {
  const game = hostedGame(entry.game);
  const text = sleepText(entry.sleep?.locale);
  const doors: Door[] = [];
  const close = async () => void (await Promise.all(doors.map((door) => door.close())));
  try {
    for (const { protocol, from, to } of doorPorts(entry)) {
      for (let port = from; port <= (to ?? from); port++) {
        if (protocol === "UDP") {
          doors.push(await listenUdp(port, (data) => game!.wakesOn!(data), wake));
          continue;
        }
        if (port === phonePort(entry)) {
          doors.push(await listenTcp(port, greetBedrock(listings.get(entry.id) ?? null, text.asleep), wake));
          continue;
        }
        const greet: Greeter = game
          ? (socket, knock) =>
              socket.on("data", (data) => {
                if (socket.writableEnded) return;
                if (!game.wakesOn!(data)) return void socket.destroy();
                socket.end(game.turnAway?.(text.waking) ?? "");
                knock();
              })
          : greetMinecraft(minecraftDoor(entry));
        doors.push(await listenTcp(port, greet, wake));
      }
    }
  } catch (err) {
    await close();
    throw err;
  }
  return { close };
}

/**
 * Has Windows ask about its firewall now, while somebody is there to answer.
 *
 * It asks once, when a program first listens for others. That would be when the
 * server falls asleep, with nobody around, and until then nobody could wake it.
 */
export function askFirewall(): void {
  if (process.platform !== "win32") return;
  const server = net.createServer((socket) => socket.destroy());
  server.on("error", () => undefined);
  server.listen(0, "0.0.0.0", () => setTimeout(() => server.close(), 1000).unref());
}

/** Up to 16 GB, an empty server is worth closing without being asked to. */
export const sleepsByDefault = (memoryBytes = os.totalmem()): boolean => memoryBytes < 17 * 1024 ** 3;

const audit = (entry: ServerEntry, action: string, ok = true) =>
  recordAudit({
    actor: SYSTEM_ACTOR,
    actorId: null,
    action,
    serverId: entry.id,
    serverName: entry.name,
    detail: null,
    ip: null,
    ok,
  });

/**
 * Stops waiting in a server's place, and frees its port.
 *
 * Whatever happens to a server from outside ends its sleep: being started, being
 * stopped for good, being deleted or having its world replaced.
 */
export async function endSleep(serverId: string, toStart = false): Promise<void> {
  emptySince.delete(serverId);
  const night = nights.get(serverId);
  if (!night) return;
  if (!night.door) {
    night.wanted = toStart;
    if (!toStart) nights.delete(serverId);
    return;
  }
  nights.delete(serverId);
  await night.door.close();
}

async function wake(serverId: string): Promise<void> {
  const entry = serverRegistry.get(serverId);
  if (!entry || !isAsleep(serverId)) return;
  audit(entry, "Szerver felébresztve");
  await startServer(entry).catch((err) => {
    audit(entry, "A szerver felébresztése nem sikerült", false);
    console.error(`[sleep] Could not wake "${entry.name}":`, err);
  });
}

export async function putToSleep(entry: ServerEntry): Promise<void> {
  if (nights.has(entry.id)) return;
  const night: Night = { door: null, wanted: false };
  nights.set(entry.id, night);
  try {
    const phones = phonePort(entry);
    const listing = phones && (await readListing(phones));
    if (listing) listings.set(entry.id, listing);
    await stopServer(entry, undefined, true);
    if (nights.get(entry.id) !== night) return;
    if (night.wanted) {
      nights.delete(entry.id);
      await startServer(entry);
      return;
    }
    let knocked = false;
    const door = await openDoor(entry, () => {
      if (knocked) return;
      knocked = true;
      void wake(entry.id);
    });
    // Somebody may have started or stopped it in the meantime.
    if (nights.get(entry.id) !== night || night.wanted) {
      await door.close();
      if (night.wanted) {
        nights.delete(entry.id);
        await startServer(entry);
      }
      return;
    }
    night.door = door;
    audit(entry, "Üres szerver elaltatva");
  } catch (err) {
    if (nights.get(entry.id) === night) nights.delete(entry.id);
    console.error(`[sleep] "${entry.name}" could not go to sleep:`, err);
  }
}

/** Whether it is certain that nobody is in, and not just that nobody was seen. */
function looksEmpty(entry: ServerEntry): boolean {
  const players = getCachedPlayers(entry.id);
  return Boolean(
    players && players.max > 0 && players.online === 0 && Date.now() - Date.parse(players.fetchedAt) < FRESH_MS
  );
}

/** Asked once more right before: the last answer may be half a minute old. */
async function isEmptyNow(entry: ServerEntry): Promise<boolean> {
  const game = hostedGame(entry.game);
  const state = gameState(entry.id);
  if (!game) {
    forgetPlayers(entry.id);
    await refreshPlayers(entry);
  } else if (game.probe) {
    if (!state) return false;
    try {
      await game.probe(entry, state);
    } catch {
      return false;
    }
  }
  return looksEmpty(entry);
}

export async function sleepRound(emptyMs = EMPTY_MS): Promise<void> {
  for (const entry of serverRegistry.list()) {
    if (!entry.sleep || nights.has(entry.id)) continue;
    if (!(await isServerRunning(entry)) || !canSleep(entry) || !looksEmpty(entry)) {
      emptySince.delete(entry.id);
      continue;
    }
    const since = emptySince.get(entry.id) ?? Date.now();
    emptySince.set(entry.id, since);
    if (Date.now() - since < emptyMs || !(await isEmptyNow(entry))) continue;
    emptySince.delete(entry.id);
    void putToSleep(entry);
  }
}

export function startSleepWatch(): void {
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    void sleepRound()
      .catch((err) => console.error("[sleep]", err))
      .finally(() => (busy = false));
  }, ROUND_MS).unref();
}
