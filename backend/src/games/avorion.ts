import fsp from "node:fs/promises";
import path from "node:path";
import { asciiName, assertSimplePassword, newPassword, onWindows, saveDir, type GameState, type HostedGame } from "./game";
import { freePort, isTcpFree, isUdpFree } from "./game-files";
import { withIni } from "./ini";
import { sourceRcon } from "./remote";
import { steamApp } from "./steam-app";
import type { HostedConfig } from "../types";

/**
 * Running an Avorion server, on Windows.
 *
 * Most of what it is told goes on its command line. The password does not: it
 * is only read from server.ini, inside the galaxy, so that file is there before
 * the galaxy is. It is asked and stopped over RCON, and ignores its console.
 */

const app = steamApp("565060", "avorion", path.join("bin", "AvorionServer.exe"), "Avorion");
const MAX_PLAYERS = 10;
const GALAXY = "hearthost";
const DIFFICULTY: Record<string, string> = { easy: "-1", normal: "0", hard: "1", expert: "3" };
/** What it uses besides its own port, counted from that. */
const QUERY = 3;
const STEAM_QUERY = 20;
const STEAM_MASTER = 21;

export const launchArguments = (name: string, saves: string, config: HostedConfig): string[] => [
  ...["--galaxy-name", GALAXY],
  ...["--datapath", saves],
  ...["--server-name", asciiName(name)],
  ...["--port", String(config.port)],
  ...["--query-port", String(config.port! + QUERY)],
  ...["--steam-query-port", String(config.port! + STEAM_QUERY)],
  ...["--steam-master-port", String(config.port! + STEAM_MASTER)],
  ...["--max-players", String(MAX_PLAYERS)],
  ...["--difficulty", DIFFICULTY[config.preset] ?? "0"],
  ...["--multiplayer", "1"],
  // Not in the public list: the address is how friends find it.
  ...["--listed", "0"],
  ...["--send-crash-reports", "0"],
  ...["--rcon-ip", "127.0.0.1"],
  ...["--rcon-port", String(config.controlPort)],
  ...["--rcon-password", config.adminPassword!],
];

/** "online players (2): …" */
export function readPlayers(state: GameState, answer: string): void {
  const count = /online players \((\d+)\)/.exec(answer);
  if (!count) throw new Error("Not a list of players");
  state.players = Number(count[1]);
}

export const avorion: HostedGame = {
  id: "avorion",
  label: "Avorion",
  presets: ["easy", "normal", "hard", "expert"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  routerPorts: ({ port }) => [
    { protocol: "TCP", from: port! },
    { protocol: "UDP", from: port! },
    { protocol: "UDP", from: port! + QUERY },
    { protocol: "UDP", from: port! + STEAM_QUERY, to: port! + STEAM_MASTER },
  ],
  commands: false,
  downloadMb: 140,
  neededBytes: 1024 ** 3,
  roomyMemoryMb: 6_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(27000, 30, others, async (port) => {
      const free = await Promise.all([isTcpFree(port), ...[0, QUERY, STEAM_QUERY, STEAM_MASTER].map((n) => isUdpFree(port + n))]);
      return free.every(Boolean);
    }),
    controlPort: await freePort(27315, 1, others, isTcpFree),
    password: newPassword(name),
    adminPassword: newPassword(),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const folder = path.join(saveDir(entry), GALAXY);
    const file = path.join(folder, "server.ini");
    await fsp.mkdir(folder, { recursive: true });
    const before = await fsp.readFile(file, "utf-8").catch(() => "");
    await fsp.writeFile(file, withIni(before, "Administration", { password: entry.hosted!.password! }), "utf-8");
    return {
      command: path.join(app.dir(), "bin", "AvorionServer.exe"),
      args: launchArguments(entry.name, saveDir(entry), entry.hosted!),
      cwd: app.dir(),
      env: {},
    };
  },
  read: (state, line) => {
    if (/\bServer startup complete\b/.test(line)) state.ready = true;
  },
  probe: async (entry, state) => {
    if (state.ready) readPlayers(state, await sourceRcon(entry, "/players"));
  },
  stopsWhileLoading: false,
  worldFile: /^hearthost[\\/]server\.dat/,
  // It saves on the way out.
  askToStop: async (_pid, _type, entry, state) => {
    await sourceRcon(entry, "/stop");
    if (state) state.quitting = true;
  },
  saveNow: async (entry) => {
    await sourceRcon(entry, "/save");
    // It answers at once and writes in the seconds after.
    await new Promise((r) => setTimeout(r, 5_000));
  },
};
