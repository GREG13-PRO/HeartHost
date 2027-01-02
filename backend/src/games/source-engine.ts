import fsp from "node:fs/promises";
import path from "node:path";
import { asciiName, assertSimplePassword, newPassword, onWindows, type GameState, type HostedGame } from "./game";
import { folderName, freePort, isTcpFree, isUdpFree } from "./game-files";
import { inHiddenConsole } from "./hidden-console";
import { sourceRcon } from "./remote";
import { steamApp } from "./steam-app";
import type { HostedConfig, HostedGameId } from "../types";

/**
 * Counter-Strike: Source, Garry's Mod, Team Fortress 2 and their relatives, on
 * Windows: games on one engine, whose servers are the same program.
 *
 * It wants to read a real console and crashes on anything else, so it is let
 * have its own, out of sight (hidden-console.ts). Names and passwords go into a
 * file, and nothing somebody typed is ever among its arguments.
 */

interface SourceGame {
  id: HostedGameId;
  label: string;
  appId: string;
  exe: string;
  /** Its own folder among the files, which is also what it is called there. */
  mod: string;
  map: string;
  maxPlayers: number;
  more?: string[];
  /** Settings it cannot be joined without. */
  settings?: string[];
  /** Goes back to a name of its own at every map, so it has to be told again. */
  forgetsName?: boolean;
  downloadMb: number;
  neededGb: number;
  untested?: boolean;
}

export const settingsOf = (name: string, config: HostedConfig, more: string[] = []): string =>
  [
    `hostname "${asciiName(name)}"`,
    `sv_password "${config.password}"`,
    `rcon_password "${config.adminPassword}"`,
    "sv_lan 0",
    ...more,
    "",
  ].join("\n");

export const launchArguments = (game: Pick<SourceGame, "mod" | "map" | "maxPlayers" | "more" | "forgetsName">, file: string, port: number) => [
  "-console",
  ...["-game", game.mod],
  ...["-ip", "0.0.0.0"],
  ...["-port", String(port)],
  "-norestart",
  "-nohltv",
  ...["-maxplayers", String(game.maxPlayers)],
  ...(game.more ?? []),
  ...(game.forgetsName ? ["+servercfgfile", file] : []),
  ...["+exec", file],
  ...["+map", game.map],
];

/** What "status" answers: a line with the count, and one for everybody in. */
export function readStatus(state: GameState, answer: string): void {
  const count = /^players\s*:\s*(\d+)/m.exec(answer);
  if (!count) throw new Error("Not a list of players");
  state.ready = true;
  state.players = Number(count[1]);
  state.names = new Map(
    // Robots have the word BOT where the others have their Steam number.
    [...answer.matchAll(/^#\s*(\d+)\s+"(.*)"\s+(?!BOT)\S+/gm)].map(([, id, name]) => [id, name])
  );
}

function sourceGame(game: SourceGame): HostedGame {
  const app = steamApp(game.appId, game.id, game.exe, game.label);
  return {
    id: game.id,
    label: game.label,
    presets: ["normal"],
    defaultPreset: "normal",
    presetFixed: false,
    maxPlayers: game.maxPlayers,
    joinBy: "address",
    tunnel: { type: null, protocol: "udp" },
    routerPorts: ({ port }) => [{ protocol: "UDP", from: port! }],
    commands: false,
    downloadMb: game.downloadMb,
    neededBytes: game.neededGb * 1024 ** 3,
    roomyMemoryMb: 6_000,
    untested: game.untested,

    supported: onWindows,
    installed: app.installed,
    update: app.update,
    newConfig: async (name, preset, others) => {
      // It is asked over TCP on the very port people play on.
      const port = await freePort(27015, 1, others, async (port) => (await isUdpFree(port)) && (await isTcpFree(port)));
      return { preset, port, controlPort: port, password: newPassword(name), adminPassword: newPassword() };
    },
    assertConfig: (_name, config) => assertSimplePassword(config.password),
    launch: async (entry) => {
      const file = `${folderName(entry.id)}.cfg`;
      const folder = path.join(app.dir(), game.mod, "cfg");
      await fsp.mkdir(folder, { recursive: true });
      await fsp.writeFile(path.join(folder, file), settingsOf(entry.name, entry.hosted!, game.settings), "utf-8");
      return inHiddenConsole(path.join(app.dir(), game.exe), launchArguments(game, file, entry.hosted!.port!), app.dir());
    },
    read: () => undefined,
    probe: async (entry, state) => readStatus(state, await sourceRcon(entry, "status")),
    stopsWhileLoading: false,
    // A round is all there is to lose.
    nothingToLose: () => true,
    worldFile: /(?!)/,
    noBackup: "Ennél a játéknál nincs elmentett világ, amiről másolat készülhetne: minden kör elölről kezdődik.",
    askToStop: async (_pid, _type, entry, state) => {
      await sourceRcon(entry, "quit").catch(() => undefined);
      if (state) state.quitting = true;
    },
  };
}

export const counterStrikeSource = sourceGame({
  id: "counter-strike-source",
  label: "Counter-Strike: Source",
  appId: "232330",
  exe: "srcds_win64.exe",
  mod: "cstrike",
  map: "de_dust2",
  maxPlayers: 16,
  downloadMb: 2300,
  neededGb: 5,
});

export const garrysMod = sourceGame({
  id: "garrys-mod",
  label: "Garry's Mod",
  appId: "4020",
  exe: "srcds.exe",
  mod: "garrysmod",
  map: "gm_construct",
  maxPlayers: 16,
  more: ["+gamemode", "sandbox"],
  downloadMb: 6700,
  neededGb: 10,
});

export const teamFortress2 = sourceGame({
  id: "team-fortress-2",
  label: "Team Fortress 2",
  appId: "232250",
  exe: "srcds_win64.exe",
  mod: "tf",
  map: "cp_dustbowl",
  maxPlayers: 24,
  downloadMb: 13_900,
  neededGb: 18,
  untested: true,
});

export const left4Dead2 = sourceGame({
  id: "left-4-dead-2",
  label: "Left 4 Dead 2",
  appId: "222860",
  exe: "srcds.exe",
  mod: "left4dead2",
  map: "c1m1_hotel",
  // Four survivors; it takes no more in a campaign.
  maxPlayers: 4,
  // Otherwise it only lets in those who come from a lobby on Steam.
  settings: ["sv_allow_lobby_connect_only 0"],
  downloadMb: 4700,
  neededGb: 15,
});

export const halfLife2Deathmatch = sourceGame({
  id: "half-life-2-deathmatch",
  label: "Half-Life 2: Deathmatch",
  appId: "232370",
  exe: "srcds_win64.exe",
  mod: "hl2mp",
  map: "dm_lockdown",
  maxPlayers: 16,
  forgetsName: true,
  downloadMb: 390,
  neededGb: 3,
});

export const dayOfDefeatSource = sourceGame({
  id: "day-of-defeat-source",
  label: "Day of Defeat: Source",
  appId: "232290",
  exe: "srcds_win64.exe",
  mod: "dod",
  map: "dod_anzio",
  maxPlayers: 24,
  downloadMb: 850,
  neededGb: 4,
});
