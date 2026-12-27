import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import {
  asciiName,
  assertSimplePassword,
  newPassword,
  onWindows,
  saveDir,
  type GameState,
  type HostedGame,
} from "./game";
import { freePort, isTcpFree, isUdpFree, linkFolder } from "./game-files";
import { askHttp } from "./remote";
import { steamApp } from "./steam-app";
import type { HostedConfig, ServerEntry } from "../types";

/**
 * Running a Palworld server, on Windows.
 *
 * It keeps its world and its settings inside its own program folder, in
 * Pal\Saved, and takes no other place for them. So that folder is made to lead
 * to the server being started, which also means one of them at a time.
 *
 * Asked and stopped over its REST API, as described at docs.palworldgame.com.
 */

const app = steamApp("2394010", "palworld", "PalServer.exe", "Palworld");
const MAX_PLAYERS = 16;

/** Sets values in the one long line of settings, and leaves the rest alone. */
export function withSettings(ini: string, values: Record<string, string>): string {
  if (!/OptionSettings=\(/.test(ini)) ini = "[/Script/Pal.PalGameWorldSettings]\nOptionSettings=()\n";
  for (const [key, value] of Object.entries(values)) {
    const present = new RegExp(`([(,]\\s*${key}=)("(?:[^"\\\\]|\\\\.)*"|[^,()]*)`);
    ini = present.test(ini)
      ? ini.replace(present, (_all, before: string) => before + value)
      : ini.replace("OptionSettings=(", () => `OptionSettings=(${key}=${value},`);
  }
  return ini.replace(/,\)/, ")");
}

export const settingsOf = (name: string, config: HostedConfig): Record<string, string> => ({
  ServerName: `"${asciiName(name)}"`,
  ServerPassword: `"${config.password}"`,
  AdminPassword: `"${config.adminPassword}"`,
  ServerPlayerMaxNum: String(MAX_PLAYERS),
  RESTAPIEnabled: "True",
  RESTAPIPort: String(config.controlPort),
});

function rest(entry: ServerEntry, what: "players" | "save" | "shutdown", body?: unknown): Promise<unknown> {
  const { controlPort, adminPassword } = entry.hosted!;
  return askHttp(`http://127.0.0.1:${controlPort}/v1/api/${what}`, {
    method: what === "players" ? "GET" : "POST",
    headers: { Authorization: `Basic ${Buffer.from(`admin:${adminPassword}`).toString("base64")}` },
    body,
  });
}

export function readPlayers(state: GameState, answer: unknown): void {
  const players = (answer as { players?: { name?: unknown; userId?: unknown; playerId?: unknown }[] } | null)?.players;
  if (!Array.isArray(players)) throw new Error("Not a list of players");
  state.ready = true;
  state.names = new Map(
    players.map((player, i) => [String(player.userId ?? player.playerId ?? i), String(player.name ?? "?")])
  );
}

export const palworld: HostedGame = {
  id: "palworld",
  label: "Palworld",
  presets: ["normal"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: "palworld", protocol: "udp", byIp: true },
  routerPorts: ({ port }) => [{ protocol: "UDP", from: port! }],
  commands: false,
  downloadMb: 5400,
  neededBytes: 9 * 1024 ** 3,
  minimumMemoryMb: 7_000,
  roomyMemoryMb: 20_000,
  oneAtATime: "palworld",

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(8211, 1, others, isUdpFree),
    controlPort: await freePort(8212, 1, others, isTcpFree),
    password: newPassword(name),
    adminPassword: newPassword(),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const folder = path.join(saveDir(entry), "Config", "WindowsServer");
    const file = path.join(folder, "PalWorldSettings.ini");
    await fsp.mkdir(folder, { recursive: true });
    // What somebody changed in it by hand stays; only what has to be is set.
    const from = fs.existsSync(file) ? file : path.join(app.dir(), "DefaultPalWorldSettings.ini");
    const before = await fsp.readFile(from, "utf-8").catch(() => "");
    await fsp.writeFile(file, withSettings(before, settingsOf(entry.name, entry.hosted!)), "utf-8");
    await linkFolder(path.join(app.dir(), "Pal", "Saved"), saveDir(entry));
    return {
      command: path.join(app.dir(), "PalServer.exe"),
      args: [`-port=${entry.hosted!.port}`, `-players=${MAX_PLAYERS}`],
      cwd: app.dir(),
      env: {},
    };
  },
  read: () => undefined,
  probe: async (entry, state) => readPlayers(state, await rest(entry, "players")),
  stopsWhileLoading: false,
  worldFile: /^SaveGames[\\/].*Level\.sav$/,
  askToStop: async (_pid, _type, entry, state) => {
    await rest(entry, "save").catch(() => undefined);
    await rest(entry, "shutdown", { waittime: 1, message: "Hearthost" });
    if (state) state.quitting = true;
  },
  // Nobody else has a reason to send several packets there; see the counting.
  wakesOn: () => true,
  saveNow: async (entry) => void (await rest(entry, "save")),
};
