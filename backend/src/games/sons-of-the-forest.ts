import fsp from "node:fs/promises";
import path from "node:path";
import { pressCtrlC } from "./ctrl-c";
import { asciiName, assertSimplePassword, newPassword, onWindows, saveDir, type HostedGame } from "./game";
import { freePort, isUdpFree } from "./game-files";
import { steamApp } from "./steam-app";
import { steamQuery } from "./steam-query";
import type { HostedConfig } from "../types";

/**
 * Running a Sons of the Forest server, on Windows.
 *
 * Its settings are a JSON file in the folder its saves go to. Whenever one of
 * its own files is missing it makes that and asks to be started again, so all
 * of them are there before the first start.
 */

const app = steamApp("2465200", "sons-of-the-forest", "SonsOfTheForestDS.exe", "Sons of the Forest");
const MAX_PLAYERS = 8;
/** The game the server belongs to. */
const GAME_ID = "1326470";
const MODES: Record<string, string> = { peaceful: "Peaceful", normal: "Normal", hard: "Hard" };

export const settingsOf = (name: string, config: HostedConfig) => ({
  IpAddress: "0.0.0.0",
  GamePort: config.port,
  QueryPort: config.queryPort,
  BlobSyncPort: config.filePort,
  ServerName: asciiName(name),
  MaxPlayers: MAX_PLAYERS,
  Password: config.password,
  LanOnly: false,
  SaveSlot: 1,
  SaveMode: "Continue",
  GameMode: MODES[config.preset] ?? "Normal",
  SaveInterval: 600,
  LogFilesEnabled: false,
  // It would refuse to start without a way in from the internet.
  SkipNetworkAccessibilityTest: true,
});

export const sonsOfTheForest: HostedGame = {
  id: "sons-of-the-forest",
  label: "Sons of the Forest",
  presets: ["peaceful", "normal", "hard"],
  defaultPreset: "normal",
  presetFixed: true,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  routerPorts: ({ port, queryPort, filePort }) => [
    { protocol: "UDP", from: port! },
    { protocol: "UDP", from: queryPort! },
    { protocol: "UDP", from: filePort! },
  ],
  commands: false,
  downloadMb: 3350,
  neededBytes: 6 * 1024 ** 3,
  roomyMemoryMb: 14_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(8766, 1, others, isUdpFree),
    queryPort: await freePort(27016, 1, others, isUdpFree),
    filePort: await freePort(9700, 1, others, isUdpFree),
    password: newPassword(name),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const saves = saveDir(entry);
    const file = path.join(saves, "dedicatedserver.cfg");
    await fsp.mkdir(saves, { recursive: true });
    // What somebody added to it by hand stays.
    const before = await fsp
      .readFile(file, "utf-8")
      .then(JSON.parse)
      .catch(() => ({ GameSettings: {}, CustomGameModeSettings: {} }));
    await fsp.writeFile(file, JSON.stringify({ ...before, ...settingsOf(entry.name, entry.hosted!) }, null, 2), "utf-8");
    await fsp.writeFile(path.join(saves, "ownerswhitelist.txt"), "", { flag: "wx" }).catch(() => undefined);
    await fsp.writeFile(path.join(app.dir(), "steam_appid.txt"), GAME_ID, "utf-8");
    return {
      command: path.join(app.dir(), "SonsOfTheForestDS.exe"),
      args: ["-userdatapath", saves],
      cwd: app.dir(),
      env: { SteamAppId: GAME_ID, SteamGameId: GAME_ID },
    };
  },
  read: () => undefined,
  // Two thousand lines about pictures a server never draws.
  isNoise: (line) => /^(?:No mesh data available|ERROR: Shader|WARNING: Shader|\s*"memorysetup-|There is no texture data)/.test(line),
  probe: (entry, state) => steamQuery(entry.hosted!.queryPort!, state),
  stopsWhileLoading: false,
  worldFile: /^Saves[\\/].*\.(?:json|zip)$/,
  askToStop: (pid) => pressCtrlC(pid),
};
