import fsp from "node:fs/promises";
import path from "node:path";
import { pressCtrlC } from "./ctrl-c";
import { asciiName, assertSimplePassword, newPassword, onWindows, saveDir, type HostedGame } from "./game";
import { freePort, isUdpFree } from "./game-files";
import { steamApp } from "./steam-app";
import { steamQuery } from "./steam-query";
import type { HostedConfig } from "../types";

/**
 * Running an Enshrouded server, on Windows.
 *
 * Its settings are one JSON file, described at enshrouded.zendesk.com. It has
 * no password of its own any more: groups of players do, each with what its
 * members may do. Here there is a single group, and it may do everything.
 */

const app = steamApp("2278520", "enshrouded", "enshrouded_server.exe", "Enshrouded");
const MAX_PLAYERS = 8;
const PRESETS: Record<string, string> = { easy: "Relaxed", normal: "Default", hard: "Hard" };

export const settingsOf = (name: string, folder: string, config: HostedConfig) => ({
  name: asciiName(name),
  saveDirectory: path.join(folder, "save"),
  logDirectory: path.join(folder, "logs"),
  ip: "0.0.0.0",
  queryPort: config.port,
  slotCount: MAX_PLAYERS,
  gameSettingsPreset: PRESETS[config.preset] ?? "Default",
  userGroups: [
    {
      name: "Friend",
      password: config.password,
      canKickBan: false,
      canAccessInventories: true,
      canEditWorld: true,
      canEditBase: true,
      canExtendBase: true,
      reservedSlots: 0,
    },
  ],
});

export const enshrouded: HostedGame = {
  id: "enshrouded",
  label: "Enshrouded",
  presets: ["easy", "normal", "hard"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: null, protocol: "udp" },
  routerPorts: ({ port }) => [{ protocol: "UDP", from: port! }],
  commands: false,
  downloadMb: 7800,
  neededBytes: 11 * 1024 ** 3,
  minimumMemoryMb: 7_000,
  roomyMemoryMb: 20_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(15637, 1, others, isUdpFree),
    password: newPassword(name),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const file = path.join(entry.folder, "enshrouded_server.json");
    await fsp.mkdir(saveDir(entry), { recursive: true });
    // What somebody added to it by hand stays.
    const before = await fsp.readFile(file, "utf-8").then(JSON.parse).catch(() => ({}));
    const settings = { ...before, ...settingsOf(entry.name, entry.folder, entry.hosted!) };
    await fsp.writeFile(file, JSON.stringify(settings, null, 2), "utf-8");
    return {
      command: path.join(app.dir(), "enshrouded_server.exe"),
      args: ["--config", file],
      cwd: app.dir(),
      env: {},
    };
  },
  read: () => undefined,
  probe: (entry, state) => steamQuery(entry.hosted!.port!, state),
  stopsWhileLoading: false,
  worldFile: /^[0-9a-f]{8}/,
  askToStop: (pid) => pressCtrlC(pid),
};
