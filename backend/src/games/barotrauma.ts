import fsp from "node:fs/promises";
import path from "node:path";
import { assertSimplePassword, newPassword, onWindows, plainName, saveDir, type GameState, type HostedGame } from "./game";
import { freePort, isUdpFree } from "./game-files";
import { steamApp } from "./steam-app";
import type { HostedConfig } from "../types";

/**
 * Running a Barotrauma server, on Windows.
 *
 * Its settings are read from files beside the program, which every server of
 * the game would share, so only one runs at a time and they are written before
 * each start. Nobody is in charge on it: submarine and mode are voted on, and a
 * round starts once the crew is ready. With nobody in charge, the game lets
 * everybody set up a campaign.
 *
 * It reads no commands from a program. That takes nothing away from stopping:
 * a campaign is saved when a round ends, and its own "quit" saves none either.
 */

const app = steamApp("1026340", "barotrauma", "DedicatedServer.exe", "Barotrauma");
const MAX_PLAYERS = 16;

const escapeXml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** What is not in here is as the makers have it. */
export function settingsOf(name: string, config: HostedConfig): string {
  const settings: Record<string, string> = {
    port: String(config.port),
    queryport: String(config.queryPort),
    password: config.password!,
    // Opening the router is for the person to decide, not for this file.
    enableupnp: "false",
    ServerName: plainName(name).slice(0, 60),
    IsPublic: "False",
    MaxPlayers: String(MAX_PLAYERS),
    SubSelectionMode: "Vote",
    ModeSelectionMode: "Vote",
    StartWhenClientsReady: "True",
    // Through playit.gg everybody comes from one address, and one friend who
    // mistypes the password would lock out the others too.
    BanAfterWrongPassword: "False",
  };
  const lines = Object.entries(settings).map(([key, value]) => `  ${key}="${escapeXml(value)}"`);
  return `<?xml version="1.0" encoding="utf-8"?>\n<serversettings\n${lines.join("\n")} />\n`;
}

/** The program's own settings, with the campaigns kept in a folder of ours. */
export function withSavePath(before: string, folder: string): string {
  const attribute = ` savepath="${escapeXml(folder)}"`;
  if (/\ssavepath="[^"]*"/.test(before)) return before.replace(/\ssavepath="[^"]*"/, () => attribute);
  if (/<config\b/.test(before)) return before.replace(/<config\b/, () => `<config${attribute}`);
  return `<?xml version="1.0" encoding="utf-8"?>\n<config${attribute} />\n`;
}

export function readLine(state: GameState, raw: string): void {
  // The time is on a line of its own, and what happened on the next.
  const line = raw.trim();
  if (line === "Server started") state.ready = true;
  // Chat is "name: text", and a name has no colon in it.
  const [, name, what] = /^([^:]+) has (joined|left) the server\.$/.exec(line) ?? /^([^:]+) has (disconnected)\b/.exec(line) ?? [];
  if (!name) return;
  if (what === "joined") state.names.set(name, name);
  else state.names.delete(name);
}

export const barotrauma: HostedGame = {
  id: "barotrauma",
  label: "Barotrauma",
  presets: ["normal"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: null, protocol: "udp" },
  routerPorts: ({ port }) => [{ protocol: "UDP", from: port! }],
  commands: false,
  downloadMb: 80,
  neededBytes: 1024 ** 3,
  roomyMemoryMb: 6_000,
  oneAtATime: "barotrauma",

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => {
    const port = await freePort(27115, 2, others, async (port) => (await isUdpFree(port)) && (await isUdpFree(port + 1)));
    return { preset, port, queryPort: port + 1, password: newPassword(name) };
  },
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    await fsp.mkdir(saveDir(entry), { recursive: true });
    const own = path.join(app.dir(), "config_player.xml");
    const before = await fsp.readFile(own, "utf-8").catch(() => "");
    await fsp.writeFile(own, withSavePath(before, saveDir(entry)), "utf-8");
    await fsp.writeFile(path.join(app.dir(), "serversettings.xml"), settingsOf(entry.name, entry.hosted!), "utf-8");
    return { command: path.join(app.dir(), "DedicatedServer.exe"), args: [], cwd: app.dir(), env: {} };
  },
  read: readLine,
  stopsWhileLoading: false,
  nothingToLose: () => true,
  worldFile: /^Multiplayer[\\/].+\.save$/,
  notSavedYet: "Még nincs elmentett hadjárat, ezért nincs mit lemásolni. A játék a hadjáratot minden kör végén elmenti.",
  askToStop: async () => undefined,
};
