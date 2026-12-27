import crypto from "node:crypto";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { asciiName, newPassword, onWindows, saveDir, type GameState, type HostedGame } from "./game";
import { folderName, freePort, isTcpFree, isUdpFree, linkFolder } from "./game-files";
import { webRcon } from "./remote";
import { steamApp } from "./steam-app";
import type { HostedConfig, ServerEntry } from "../types";

/**
 * Running a Rust server, on Windows, the way wiki.facepunch.com describes.
 *
 * Rust knows no password for joining: whoever has the address can come in.
 * Its world goes under "server" in its own folder, by a name that can be
 * chosen, and that name is made to lead to the server's own folder.
 */

const app = steamApp("258550", "rust", "RustDedicated.exe", "Rust");
const MAX_PLAYERS = 10;
/** Smaller than the usual 4000: quicker to make, and lighter on memory. */
const WORLD_SIZE = 3000;
/** On a machine with 8 GB. An empty server took 2.9 GB with it. */
const SMALL_WORLD_SIZE = 1500;
const worldSizeFor = (memoryBytes: number) => (memoryBytes < 12 * 1024 ** 3 ? SMALL_WORLD_SIZE : WORLD_SIZE);
const logFile = (entry: ServerEntry) => path.join(entry.folder, "rust.log");

export function launchArguments(name: string, id: string, log: string, config: HostedConfig): string[] {
  return [
    "-batchmode",
    "-nographics",
    ...["+server.port", String(config.port)],
    ...["+server.queryport", String(config.queryPort)],
    ...["+server.level", "Procedural Map"],
    ...["+server.seed", String(config.seed)],
    ...["+server.worldsize", String(config.worldSize ?? WORLD_SIZE)],
    ...["+server.maxplayers", String(MAX_PLAYERS)],
    // Not starting with a sign that would make it a switch.
    ...["+server.hostname", asciiName(name).replace(/^[+-]+/, "") || "Hearthost"],
    ...["+server.identity", folderName(id)],
    ...["+rcon.web", "1"],
    ...["+rcon.ip", "127.0.0.1"],
    ...["+rcon.port", String(config.controlPort)],
    ...["+rcon.password", config.adminPassword!],
    ...["-logfile", log],
  ];
}

export function readPlayers(state: GameState, answer: string): void {
  const players = JSON.parse(answer) as { SteamID?: unknown; DisplayName?: unknown }[];
  if (!Array.isArray(players)) throw new Error("Not a list of players");
  state.names = new Map(players.map((player, i) => [String(player.SteamID ?? i), String(player.DisplayName ?? "?")]));
}

/** When the world was last written out, and how much of it there is. */
async function lastSave(entry: ServerEntry): Promise<string> {
  const names = (await fsp.readdir(saveDir(entry)).catch(() => [])).filter((name) => name.endsWith(".sav"));
  const stats = await Promise.all(names.map((name) => fsp.stat(path.join(saveDir(entry), name)).catch(() => null)));
  return stats.map((stat) => `${stat?.mtimeMs} ${stat?.size}`).join();
}

/** It answers at once, and writes the file in the seconds after. */
async function saveWorld(entry: ServerEntry): Promise<void> {
  const before = await lastSave(entry);
  await webRcon(entry, "server.save", 20_000);
  let seen = before;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const now = await lastSave(entry);
    if (now !== before && now === seen) return;
    seen = now;
  }
}

export const rust: HostedGame = {
  id: "rust",
  label: "Rust",
  presets: ["normal"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  // playit.gg has a type for Rust, but no longer lists it; a plain port is free.
  tunnel: { type: null, protocol: "udp" },
  routerPorts: ({ port, queryPort }) => [
    { protocol: "UDP", from: port! },
    { protocol: "UDP", from: queryPort! },
  ],
  commands: false,
  downloadMb: 5900,
  neededBytes: 15 * 1024 ** 3,
  minimumMemoryMb: 7_000,
  roomyMemoryMb: 24_000,
  untested: true,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (_name, preset, others) => {
    const port = await freePort(
      28015,
      10,
      others,
      async (first) => (await isUdpFree(first)) && (await isUdpFree(first + 1)) && (await isTcpFree(first + 2))
    );
    return {
      preset,
      port,
      queryPort: port + 1,
      controlPort: port + 2,
      adminPassword: newPassword(),
      seed: crypto.randomInt(1, 2_147_483_647),
      worldSize: worldSizeFor(os.totalmem()),
    };
  },
  assertConfig: () => undefined,
  launch: async (entry) => {
    await linkFolder(path.join(app.dir(), "server", folderName(entry.id)), saveDir(entry));
    await fsp.rm(logFile(entry), { force: true });
    return {
      command: path.join(app.dir(), "RustDedicated.exe"),
      args: launchArguments(entry.name, entry.id, logFile(entry), entry.hosted!),
      cwd: app.dir(),
      env: {},
    };
  },
  logFile,
  // The first world takes many minutes to make, and it may answer before that.
  read: (state, line) => {
    if (/^(?:\[[^\]]*\]\s*)?Server startup complete\b/.test(line)) state.ready = true;
  },
  probe: async (entry, state) => {
    if (state.ready) readPlayers(state, await webRcon(entry, "playerlist"));
  },
  stopsWhileLoading: false,
  worldFile: /\.sav(?:\.\d+)?$/,
  askToStop: async (_pid, _type, entry, state) => {
    await webRcon(entry, "server.save").catch(() => undefined);
    await webRcon(entry, "quit");
    if (state) state.quitting = true;
  },
  // Nobody else has a reason to send several packets there; see the counting.
  wakesOn: () => true,
  saveNow: saveWorld,
};
