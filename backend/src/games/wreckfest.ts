import fsp from "node:fs/promises";
import path from "node:path";
import { asciiName, assertSimplePassword, newPassword, onWindows, type GameState, type HostedGame } from "./game";
import { folderName, freePort, isUdpFree } from "./game-files";
import { withIni } from "./ini";
import { steamApp } from "./steam-app";
import type { HostedConfig, ServerEntry } from "../types";

/**
 * Running a Wreckfest server, on Windows.
 *
 * Its settings are taken from the example it comes with, so that whatever a new
 * version adds is in them. What it writes itself goes to the server's folder,
 * except for its log. It does not answer Steam's question for its state, so that
 * log is what says when it is ready and who is in.
 */

const app = steamApp("361580", "wreckfest", "Wreckfest_x64.exe", "Wreckfest");
const MAX_PLAYERS = 24;
const logName = (entry: ServerEntry) => `${folderName(entry.id)}.log`;
const logFile = (entry: ServerEntry) => path.join(app.dir(), logName(entry));

/** With the makers' own example of changing tracks switched on. */
export const withSettings = (example: string, name: string, config: HostedConfig, log: string): string =>
  withIni(example.replace(/^#(?=el_\w+=)/gm, ""), null, {
    server_name: asciiName(name),
    password: config.password!,
    max_players: String(MAX_PLAYERS),
    steam_port: String(config.port! - 1),
    game_port: String(config.filePort),
    query_port: String(config.port),
    exclude_from_quickplay: "1",
    log,
  });

export function readLine(state: GameState, line: string): void {
  if (/^[\d:]+ Server connected\.$/.test(line)) state.ready = true;
  const [, name, what] = /^[\d:]+ - (.+?) has (joined|quit)\b[^.]*\.$/.exec(line) ?? [];
  // A star marks the drivers that the server plays itself.
  if (!name || name.startsWith("*")) return;
  if (what === "joined") state.names.set(name, name);
  else state.names.delete(name);
}

export const wreckfest: HostedGame = {
  id: "wreckfest",
  label: "Wreckfest",
  presets: ["normal"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  routerPorts: ({ port, filePort }) => [
    { protocol: "UDP", from: port! - 1, to: port },
    { protocol: "UDP", from: filePort! },
  ],
  commands: false,
  downloadMb: 6000,
  neededBytes: 9 * 1024 ** 3,
  roomyMemoryMb: 6_000,
  // The server starts, but nobody has seen yet whether friends can find it.
  untested: true,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    // The one it is found by; the one before it is for Steam.
    port: await freePort(27016, 10, others, async (port) => (await isUdpFree(port)) && (await isUdpFree(port - 1))),
    filePort: await freePort(33540, 1, others, isUdpFree),
    password: newPassword(name),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const example = await fsp.readFile(path.join(app.dir(), "initial_server_config.cfg"), "utf-8").catch(() => "");
    const file = `${folderName(entry.id)}.cfg`;
    await fsp.writeFile(path.join(app.dir(), file), withSettings(example, entry.name, entry.hosted!, logName(entry)), "utf-8");
    await fsp.rm(logFile(entry), { force: true });
    await fsp.writeFile(path.join(app.dir(), "steam_appid.txt"), "228380", "utf-8");
    return {
      command: path.join(app.dir(), "Wreckfest_x64.exe"),
      args: ["-s", `server_config=${file}`, `--save-dir=${entry.folder}`],
      cwd: app.dir(),
      env: {},
    };
  },
  logFile,
  read: readLine,
  stopsWhileLoading: false,
  // A race is all there is to lose.
  nothingToLose: () => true,
  worldFile: /(?!)/,
  noBackup: "Ennél a játéknál nincs elmentett világ, amiről másolat készülhetne: minden kör elölről kezdődik.",
  askToStop: async () => undefined,
};
