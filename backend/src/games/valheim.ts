import path from "node:path";
import { pressCtrlC } from "./ctrl-c";
import { assertPassword, newPassword, onWindows, plainName, saveDir, type GameState, type HostedGame } from "./game";
import { freePort, isUdpFree } from "./game-files";
import { steamApp } from "./steam-app";
import type { HostedConfig } from "../types";

/**
 * Running a Valheim server, on Windows.
 *
 * It always runs with crossplay. That way friends join with a six-digit code
 * through the game's own relay, and nobody has to touch a router.
 */

/** The game the server belongs to; the server refuses to start without it. */
const GAME_APP = "892970";
const app = steamApp("896660", "valheim", "valheim_server.exe", "Valheim");

/** How the server is started. An array, so no name can add a switch of its own. */
export function launchArguments(name: string, id: string, saves: string, config: HostedConfig): string[] {
  return [
    "-nographics",
    "-batchmode",
    "-name",
    plainName(name),
    "-port",
    String(config.port),
    "-world",
    "world",
    "-password",
    config.password ?? "",
    "-savedir",
    saves,
    // Not in the public list: the code is how friends find it.
    "-public",
    "0",
    // Half an hour is the game's own choice, and a lot of building to lose.
    "-saveinterval",
    "600",
    "-crossplay",
    // Tells servers on one computer apart. The whole id is too long for the
    // game's network, which then refuses the server.
    "-instanceid",
    id.replace(/-/g, "").slice(0, 12),
    // Left out for normal, which is what the game does when it is not told.
    ...(config.preset === "normal" ? [] : ["-preset", config.preset]),
  ];
}

/**
 * Takes in one line of the log.
 *
 * After a restart the first line about the code can still name the previous
 * one, followed a moment later by "Created new join code". The last one said is
 * the one that works.
 */
export function readLine(state: GameState, line: string): void {
  // A player's name can be anything, including a copy of one of these lines, so
  // only the part before the first quote or after the last one is believed.
  const start = line.replace(/^\d\d\/\d\d\/\d{4} \d\d:\d\d:\d\d: /, "");
  if (/^Game server connected/.test(start)) state.ready = true;
  if (/^Game - OnApplicationQuit/.test(start)) state.quitting = true;
  const created = /^Created new join code (\d{4,8}) for session /.exec(start);
  if (created) state.joinCode = created[1];

  if (!/^(?:New session server|Session|Player joined server|Player connection lost server) "/.test(start)) return;
  const tail = start.slice(start.lastIndexOf('"') + 1);
  const code = /\bjoin code (\d{4,8})\b/.exec(tail);
  if (code) state.joinCode = code[1];
  const count = /\b(\d{1,3}) player\(s\)/.exec(tail);
  if (count) state.players = Number(count[1]);
}

/** It uses the port it is given and the one after it. */
const bothFree = async (port: number) => (await isUdpFree(port)) && (await isUdpFree(port + 1));

export const valheim: HostedGame = {
  id: "valheim",
  label: "Valheim",
  presets: ["casual", "easy", "normal", "hard", "hardcore"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: 10,
  joinBy: "code",
  commands: false,
  downloadMb: 2000,
  neededBytes: 5 * 1024 ** 3,
  roomyMemoryMb: 10_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    port: await freePort(2456, 2, others, bothFree),
    password: newPassword(name),
    preset,
  }),
  assertConfig: (name, config) => assertPassword(config.password, name),
  launch: (entry) => ({
    command: path.join(app.dir(), "valheim_server.exe"),
    args: launchArguments(entry.name, entry.id, saveDir(entry), entry.hosted!),
    cwd: app.dir(),
    env: { SteamAppId: GAME_APP },
  }),
  read: readLine,
  // It does save when it is interrupted there, but then crashes on the way out.
  stopsWhileLoading: false,
  // Written last, once everything else of that save is there; worlds from before
  // it saved that way are a single .db.
  worldFile: /(?:\.ok|\.db)$/,
  askToStop: (pid) => pressCtrlC(pid),
};
