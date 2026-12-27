import crypto from "node:crypto";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { GameError, onWindows, plainName, saveDir, type GameState, type HostedGame } from "./game";
import { steamApp } from "./steam-app";

const execFileAsync = promisify(execFile);

/**
 * Running a Core Keeper server, on Windows.
 *
 * Friends join with a "game id" through Steam's relay, so there is no address
 * and no router in this either. The id can be chosen, and one chosen when the
 * server is made stays good for as long as the server exists.
 */

const app = steamApp("1963720", "core-keeper", "CoreKeeperServer.exe", "Core Keeper");

const MODES: Record<string, string> = { casual: "Casual", normal: "Normal", hard: "Hard" };

/**
 * An id the game accepts: 15 to 28 letters and digits, never Y, y, x, 0 or O.
 * It is all that keeps strangers out, so it has to be impossible to guess.
 * Without letters that look alike, because somebody may have to type it.
 */
const ID_LETTERS = "ABCDEFGHJKLMNPQRSTUVWZ23456789";
export const newGameId = () =>
  Array.from({ length: 20 }, () => ID_LETTERS[crypto.randomInt(ID_LETTERS.length)]).join("");

export function readLine(state: GameState, line: string): void {
  if (/^Started session with info: \w+/.test(line)) state.ready = true;
  if (/^Running quit handlers/.test(line)) state.quitting = true;
  // The name is whatever is between the fixed words, up to the last of them.
  const joined = /^\[userid:(\d+)\] player (.+) connected islocalplayer=/.exec(line);
  if (joined) state.names.set(joined[1], joined[2]);
  const left = /^Disconnected from userid:(\d+)/.exec(line);
  if (left) state.names.delete(left[1]);
}

export const coreKeeper: HostedGame = {
  id: "core-keeper",
  label: "Core Keeper",
  presets: ["casual", "normal", "hard"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: 8,
  joinBy: "code",
  commands: false,
  downloadMb: 500,
  neededBytes: 2 * 1024 ** 3,
  roomyMemoryMb: 8_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (_name, preset) => ({ preset, gameId: newGameId() }),
  assertConfig: (_name, config) => {
    if (!config.gameId || !/^[A-NP-WZa-wz1-9]{15,28}$/.test(config.gameId)) throw new GameError("Hibás játékazonosító.");
  },
  launch: (entry) => ({
    command: path.join(app.dir(), "CoreKeeperServer.exe"),
    args: [
      // Not -nographics: part of the world is worked out on the graphics card.
      "-batchmode",
      "-logfile",
      "-",
      "-datapath",
      saveDir(entry),
      "-world",
      "0",
      "-worldname",
      plainName(entry.name),
      "-worldmode",
      MODES[entry.hosted!.preset] ?? "Normal",
      "-maxplayers",
      "8",
      "-gameid",
      entry.hosted!.gameId!,
    ],
    cwd: app.dir(),
    env: {},
  }),
  read: readLine,
  // It finishes loading first, and then closes by itself.
  stopsWhileLoading: true,
  // Left running for a quarter of an hour with nobody on, it never saved once.
  savesOnClose: true,
  worldFile: /^worlds[\\/]0\.world\.gzip$/,
  // Without /F this is the same as closing its window, and it saves on that.
  askToStop: async (pid) => {
    await execFileAsync("taskkill", ["/pid", String(pid)], { windowsHide: true });
  },
};
