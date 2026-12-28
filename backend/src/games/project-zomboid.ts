import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { asciiName, assertSimplePassword, newPassword, onWindows, saveDir, type HostedGame } from "./game";
import { freePort, isUdpFree } from "./game-files";
import { withIni } from "./ini";
import { steamApp } from "./steam-app";
import { steamQuery } from "./steam-query";
import type { HostedConfig } from "../types";

/**
 * Running a Project Zomboid server, on Windows.
 *
 * It is a Java program that comes with a Java of its own, started by a batch
 * file. That file asks for more memory than most computers have, so what it
 * says is read out of it, and started from here with an amount that fits. It
 * listens to its console.
 */

const JAVA = path.join("jre64", "bin", "java.exe");
const app = steamApp("380870", "project-zomboid", JAVA, "Project Zomboid");
const MAX_PLAYERS = 8;
const WORLD = "hearthost";

/** In megabytes: two fifths of what there is, within reason. */
export const heapFor = (memoryBytes: number) =>
  Math.round(Math.min(8192, Math.max(2048, (memoryBytes / 1024 ** 2) * 0.4)));

/** What StartServer64.bat would start, with the memory changed. */
export function javaArguments(batch: string, heapMb: number): string[] {
  const line = /jre64\\bin\\java\.exe"?\s+(.+?)\s+zombie\.network\.GameServer/i.exec(batch)?.[1];
  const classPath = /^\s*SET\s+"?PZ_CLASSPATH=([^"\r\n]+)/im.exec(batch)?.[1].trim();
  if (!line || !classPath) throw new Error("StartServer64.bat has changed");
  const options = line
    .replace(/%PZ_CLASSPATH%/i, () => classPath)
    .split(/\s+/)
    .map((option) => option.replace(/"/g, ""))
    .filter((option) => !/^-Xm[sx]/.test(option));
  return ["-Xms512m", `-Xmx${heapMb}m`, ...options, "zombie.network.GameServer"];
}

export const settingsOf = (name: string, config: HostedConfig): Record<string, string> => ({
  PublicName: asciiName(name),
  Password: config.password!,
  // Not in the public list: the address is how friends find it.
  Public: "false",
  Open: "true",
  MaxPlayers: String(MAX_PLAYERS),
  DefaultPort: String(config.port),
  UDPPort: String(config.port! + 1),
  UPnP: "false",
});

export const projectZomboid: HostedGame = {
  id: "project-zomboid",
  label: "Project Zomboid",
  presets: ["normal"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: null, protocol: "udp", count: 2 },
  routerPorts: ({ port }) => [{ protocol: "UDP", from: port!, to: port! + 1 }],
  commands: true,
  downloadMb: 6900,
  neededBytes: 10 * 1024 ** 3,
  roomyMemoryMb: 12_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(
      16261,
      10,
      others,
      async (first) => (await isUdpFree(first)) && (await isUdpFree(first + 1))
    ),
    password: newPassword(name),
    adminPassword: newPassword(),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const folder = path.join(saveDir(entry), "Server");
    const file = path.join(folder, `${WORLD}.ini`);
    await fsp.mkdir(folder, { recursive: true });
    const before = await fsp.readFile(file, "utf-8").catch(() => "");
    await fsp.writeFile(file, withIni(before, null, settingsOf(entry.name, entry.hosted!)), "utf-8");
    const batch = await fsp.readFile(path.join(app.dir(), "StartServer64.bat"), "utf-8");
    return {
      command: path.join(app.dir(), JAVA),
      args: [
        ...javaArguments(batch, heapFor(os.totalmem())),
        ...["-statistic", "0"],
        `-cachedir=${saveDir(entry)}`,
        ...["-servername", WORLD],
        ...["-adminpassword", entry.hosted!.adminPassword!],
      ],
      cwd: app.dir(),
      env: {},
    };
  },
  read: (state, line) => {
    if (/\*{3} SERVER STARTED \*{3}/.test(line)) state.ready = true;
  },
  probe: async (entry, state) => {
    if (state.ready) await steamQuery(entry.hosted!.port!, state);
  },
  stopsWhileLoading: false,
  worldFile: /^Saves[\\/]Multiplayer[\\/].*\.(?:bin|db)$/,
  // It saves on the way out.
  askToStop: async (_pid, type, _entry, state) => {
    type("quit");
    if (state) state.quitting = true;
  },
  saveNow: async (_entry, type) => {
    type("save");
    await new Promise((r) => setTimeout(r, 5_000));
  },
};
