import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { assertSimplePassword, newPassword, onWindows, saveDir, type GameState, type HostedGame } from "./game";
import { freePort, isUdpFree } from "./game-files";
import { steamApp } from "./steam-app";
import type { HostedConfig, ServerEntry } from "../types";

/**
 * Running a Necesse server, on Windows.
 *
 * It comes from Steam with a Java of its own, and is told everything on its
 * command line. What it writes is all under one folder: the server's.
 */

const app = steamApp("1169370", "necesse", "Server.jar", "Necesse");
const MAX_PLAYERS = 10;
const WORLD = "world";
const worldFile = (entry: ServerEntry) => path.join(saveDir(entry), "saves", "worlds", `${WORLD}.zip`);

export const launchArguments = (saves: string, config: HostedConfig): string[] => [
  "-Xmx2048M",
  "-Dfile.encoding=UTF-8",
  "-Dstdout.encoding=UTF-8",
  ...["-jar", "Server.jar"],
  "-nogui",
  ...["-datadir", saves],
  ...["-world", WORLD],
  ...["-port", String(config.port)],
  ...["-slots", String(MAX_PLAYERS)],
  ...["-password", config.password!],
  ...["-pausewhenempty", "1"],
  // What it says is kept by this program already.
  ...["-logging", "0"],
];

/** "[2026-12-30 14:45:52] …", in colours. */
const plain = (line: string) =>
  // eslint-disable-next-line no-control-regex
  line.replace(/\x1b\[[0-9;]*m/g, "").replace(/^\[[\d-]+ [\d:]+\] /, "");

export function readLine(state: GameState, raw: string): void {
  const line = plain(raw);
  if (line.startsWith("Started server using port ")) state.ready = true;
  if (line.startsWith("Stopped server on ")) state.quitting = true;
  // Chat has the name in front, so it cannot be taken for one of these.
  if (/^Client "?\d+"? connected on slot \d+/.test(line)) state.players++;
  if (/^Player \d+ \(".*"\) disconnected with message: /.test(line)) state.players = Math.max(0, state.players - 1);
  // Somebody whose connection broke leaves without a word.
  if (line.startsWith("Suggesting garbage collection due to empty server")) state.players = 0;
}

export const necesse: HostedGame = {
  id: "necesse",
  label: "Necesse",
  presets: ["normal"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: null, protocol: "udp" },
  routerPorts: ({ port }) => [{ protocol: "UDP", from: port! }],
  commands: true,
  downloadMb: 80,
  neededBytes: 1024 ** 3,
  roomyMemoryMb: 5_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(14159, 1, others, isUdpFree),
    password: newPassword(name),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    await fsp.mkdir(saveDir(entry), { recursive: true });
    return {
      command: path.join(app.dir(), "jre", "bin", "java.exe"),
      args: launchArguments(saveDir(entry), entry.hosted!),
      cwd: app.dir(),
      env: {},
    };
  },
  read: readLine,
  // It repeats the password, which has no place in a log.
  isNoise: (line) => /^Started server using port .* with password "/.test(plain(line)),
  stopsWhileLoading: false,
  worldFile: /^saves[\\/]worlds[\\/]world\.zip$/,
  // It saves on the way out.
  askToStop: async (_pid, type) => type("stop"),
  saveNow: async (entry, type) => {
    const written = () => fs.statSync(worldFile(entry), { throwIfNoEntry: false })?.mtimeMs;
    const before = written();
    type("save");
    let seen = before;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 1_000));
      const now = written();
      if (now !== before && now === seen) return;
      seen = now;
    }
  },
};
