import path from "node:path";
import { pressCtrlC } from "./ctrl-c";
import { asciiName, assertSimplePassword, newPassword, onWindows, saveDir, type GameState, type HostedGame } from "./game";
import { folderName, freePort, isTcpFree, isUdpFree, linkFolder } from "./game-files";
import { steamApp } from "./steam-app";
import type { HostedConfig } from "../types";

/**
 * Running an Abiotic Factor server, on Windows.
 *
 * Everything it is told goes on its command line. Its worlds go into its own
 * program folder, by a name that can be chosen, and that name is made to lead
 * to the server's own folder.
 */

const EXE = path.join("AbioticFactor", "Binaries", "Win64", "AbioticFactorServer-Win64-Shipping.exe");
const app = steamApp("2857200", "abiotic-factor", EXE, "Abiotic Factor");
const MAX_PLAYERS = 6;

export const launchArguments = (name: string, id: string, config: HostedConfig): string[] => [
  "AbioticFactor",
  "-log",
  "-stdout",
  "-FullStdOutLogOutput",
  "-useperfthreads",
  "-NoAsyncLoadingThread",
  `-MaxServerPlayers=${MAX_PLAYERS}`,
  `-PORT=${config.port}`,
  `-QUERYPORT=${config.queryPort}`,
  "-tcp",
  `-ServerPassword=${config.password}`,
  `-SteamServerName=${asciiName(name)}`,
  `-WorldSaveName=${folderName(id)}`,
];

/** The game says who comes and goes in its chat, and nowhere else as plainly. */
export function readLine(state: GameState, line: string): void {
  if (/\bLoad map complete \/Game\/Maps\/Facility\b/.test(line)) state.ready = true;
  const [, name, what] = /CHAT LOG: (.+) has (entered|exited) the facility/.exec(line) ?? [];
  if (what === "entered") state.names.set(name, name);
  else if (what) state.names.delete(name);
}

export const abioticFactor: HostedGame = {
  id: "abiotic-factor",
  label: "Abiotic Factor",
  presets: ["normal"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: null, protocol: "udp" },
  routerPorts: ({ port, queryPort }) => [
    { protocol: "UDP", from: port! },
    { protocol: "UDP", from: queryPort! },
  ],
  commands: false,
  downloadMb: 3150,
  neededBytes: 6 * 1024 ** 3,
  roomyMemoryMb: 14_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(7777, 1, others, async (port) => (await isUdpFree(port)) && (await isTcpFree(port))),
    queryPort: await freePort(27015, 1, others, isUdpFree),
    password: newPassword(name),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const worlds = path.join(app.dir(), "AbioticFactor", "Saved", "SaveGames", "Server", "Worlds");
    await linkFolder(path.join(worlds, folderName(entry.id)), saveDir(entry));
    return {
      command: path.join(app.dir(), EXE),
      args: launchArguments(entry.name, entry.id, entry.hosted!),
      cwd: app.dir(),
      env: {},
    };
  },
  read: readLine,
  stopsWhileLoading: false,
  worldFile: /\.sav$/,
  askToStop: (pid) => pressCtrlC(pid),
};
