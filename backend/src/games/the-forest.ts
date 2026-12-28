import fsp from "node:fs/promises";
import path from "node:path";
import { asciiName, assertSimplePassword, newPassword, onWindows, saveDir, type HostedGame } from "./game";
import { freePort, isUdpFree } from "./game-files";
import { steamApp } from "./steam-app";
import { steamQuery } from "./steam-query";
import type { HostedConfig, ServerEntry } from "../types";

/** Running a server of The Forest, on Windows. Its settings are a word and a value to a line. */

const app = steamApp("556450", "the-forest", "TheForestDedicatedServer.exe", "The Forest");
const MAX_PLAYERS = 8;
/** The game the server belongs to. */
const GAME_ID = "242760";
const DIFFICULTY: Record<string, string> = { peaceful: "Peaceful", normal: "Normal", hard: "Hard" };
const settingsFile = (entry: ServerEntry) => path.join(entry.folder, "server.cfg");

export const settingsOf = (name: string, saves: string, config: HostedConfig): string =>
  Object.entries({
    // Every way in: with one address, this computer itself would be left out.
    serverIP: "0.0.0.0",
    serverSteamPort: config.filePort,
    serverGamePort: config.port,
    serverQueryPort: config.queryPort,
    serverName: asciiName(name),
    serverPlayers: MAX_PLAYERS,
    enableVAC: "off",
    serverPassword: config.password,
    serverPasswordAdmin: config.adminPassword,
    // Without the owner's Steam account it is not listed, but can be joined.
    serverSteamAccount: "",
    serverAutoSaveInterval: 15,
    difficulty: DIFFICULTY[config.preset] ?? "Normal",
    initType: "Continue",
    slot: 1,
    showLogs: "off",
    serverContact: "hearthost@example.com",
    veganMode: "off",
    vegetarianMode: "off",
    resetHolesMode: "off",
    treeRegrowMode: "off",
    allowBuildingDestruction: "on",
    allowEnemiesCreativeMode: "off",
    allowCheats: "off",
    realisticPlayerDamage: "off",
    saveFolderPath: `${saves}${path.sep}`,
    targetFpsIdle: 5,
    targetFpsActive: 0,
  })
    .map(([key, value]) => `${key} ${value}\r\n`)
    .join("");

export const theForest: HostedGame = {
  id: "the-forest",
  label: "The Forest",
  presets: ["peaceful", "normal", "hard"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  routerPorts: ({ port, queryPort, filePort }) => [
    { protocol: "UDP", from: filePort! },
    { protocol: "UDP", from: port! },
    { protocol: "UDP", from: queryPort! },
  ],
  commands: false,
  downloadMb: 1750,
  neededBytes: 4 * 1024 ** 3,
  roomyMemoryMb: 10_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => {
    const port = await freePort(
      27015,
      10,
      others,
      async (first) => (await isUdpFree(first)) && (await isUdpFree(first + 1))
    );
    return {
      preset,
      port,
      queryPort: port + 1,
      filePort: await freePort(8766, 1, others, isUdpFree),
      password: newPassword(name),
      adminPassword: newPassword(),
    };
  },
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    await fsp.mkdir(saveDir(entry), { recursive: true });
    const settings = settingsOf(entry.name, saveDir(entry), entry.hosted!);
    await fsp.writeFile(settingsFile(entry), settings, "utf-8");
    return {
      command: path.join(app.dir(), "TheForestDedicatedServer.exe"),
      args: ["-batchmode", "-nographics", "-dedicated", "-configfilepath", settingsFile(entry)],
      cwd: app.dir(),
      env: { SteamAppId: GAME_ID, SteamGameId: GAME_ID },
    };
  },
  read: () => undefined,
  // Hundreds of these, about pictures a server never draws.
  isNoise: (line) => /^RenderTexture\.Create failed/.test(line),
  probe: (entry, state) => steamQuery(entry.hosted!.queryPort!, state),
  stopsWhileLoading: false,
  worldFile: /__RESUME__|\.(?:sav|dat|info)$/i,
  // Nothing asks it to save: not its console, not Ctrl+C. It does that on its
  // own every quarter of an hour, which the wizard says beforehand.
  nothingToLose: () => true,
  askToStop: async () => undefined,
};
