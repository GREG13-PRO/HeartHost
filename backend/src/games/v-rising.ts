import fsp from "node:fs/promises";
import path from "node:path";
import { asciiName, assertSimplePassword, newPassword, onWindows, saveDir, type GameState, type HostedGame } from "./game";
import { freePort, isTcpFree, isUdpFree } from "./game-files";
import { sourceRcon } from "./remote";
import { steamApp } from "./steam-app";
import type { HostedConfig, ServerEntry } from "../types";

/**
 * Running a V Rising server, on Windows.
 *
 * Its settings are a JSON file beside its saves. Ctrl+C does nothing to it: it
 * is told to close over RCON, says goodbye to everybody, and takes about a
 * minute over saving the world and going.
 */

const app = steamApp("1829350", "v-rising", "VRisingServer.exe", "V Rising");
const MAX_PLAYERS = 10;
const logFile = (entry: ServerEntry) => path.join(entry.folder, "vrising.log");

export const settingsOf = (name: string, config: HostedConfig) => ({
  Name: asciiName(name),
  Description: "",
  Port: config.port,
  QueryPort: config.queryPort,
  MaxConnectedUsers: MAX_PLAYERS,
  MaxConnectedAdmins: 2,
  SaveName: "world",
  Password: config.password,
  // Not in the public lists: the address is how friends find it.
  ListOnSteam: false,
  ListOnEOS: false,
  AutoSaveCount: 10,
  AutoSaveInterval: 120,
  GameSettingsPreset: config.preset === "pvp" ? "StandardPvP" : "StandardPvE",
  Rcon: { Enabled: true, Port: config.controlPort, Password: config.adminPassword },
});

export function readLine(state: GameState, line: string): void {
  if (line.includes("[Server] Startup Completed")) state.ready = true;
  const user = /\bUser '\{Steam (\d+)\}'/.exec(line)?.[1];
  if (!user) return;
  if (/' connected as ID/.test(line)) state.names.set(user, /Character: '([^']+)'/.exec(line)?.[1] ?? "?");
  else if (/\bdisconnected\b/.test(line)) state.names.delete(user);
}

export const vRising: HostedGame = {
  id: "v-rising",
  label: "V Rising",
  presets: ["pve", "pvp"],
  defaultPreset: "pve",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: null, protocol: "udp" },
  routerPorts: ({ port, queryPort }) => [{ protocol: "UDP", from: port!, to: queryPort! }],
  commands: false,
  downloadMb: 1950,
  neededBytes: 4 * 1024 ** 3,
  roomyMemoryMb: 12_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => {
    const port = await freePort(
      9876,
      10,
      others,
      async (first) => (await isUdpFree(first)) && (await isUdpFree(first + 1))
    );
    return {
      preset,
      port,
      queryPort: port + 1,
      controlPort: await freePort(25575, 1, others, isTcpFree),
      password: newPassword(name),
      adminPassword: newPassword(),
    };
  },
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const folder = path.join(saveDir(entry), "Settings");
    const file = path.join(folder, "ServerHostSettings.json");
    await fsp.mkdir(folder, { recursive: true });
    // What somebody added to it by hand stays.
    const before = await fsp.readFile(file, "utf-8").then(JSON.parse).catch(() => ({}));
    await fsp.writeFile(file, JSON.stringify({ ...before, ...settingsOf(entry.name, entry.hosted!) }, null, 2), "utf-8");
    await fsp.rm(logFile(entry), { force: true });
    return {
      command: path.join(app.dir(), "VRisingServer.exe"),
      args: ["-persistentDataPath", saveDir(entry), "-logFile", logFile(entry), "-batchmode", "-nographics"],
      cwd: app.dir(),
      // The game the server belongs to.
      env: { SteamAppId: "1604030" },
    };
  },
  logFile,
  read: readLine,
  stopsWhileLoading: false,
  worldFile: /^Saves[\\/].*\.save(?:\.gz)?$/,
  askToStop: async (_pid, _type, entry, state) => {
    await sourceRcon(entry, "shutdown 1 Hearthost");
    // Asked again, it would start counting from the beginning.
    if (state) state.quitting = true;
  },
};
