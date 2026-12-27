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
import { freePort, isTcpFree, isUdpFree } from "./game-files";
import { telnet } from "./remote";
import { steamApp } from "./steam-app";
import type { HostedConfig, ServerEntry } from "../types";

/**
 * Running a 7 Days to Die server, on Windows.
 *
 * Its settings are an XML file, taken from the package so that whatever a new
 * version adds is in it. It is asked and stopped over telnet, which without a
 * password only listens on this computer.
 */

const app = steamApp("294420", "7-days-to-die", "7DaysToDieServer.exe", "7 Days to Die");
const MAX_PLAYERS = 8;
const DIFFICULTY: Record<string, string> = { easy: "0", normal: "1", hard: "3", expert: "5" };
const settingsFile = (entry: ServerEntry) => path.join(entry.folder, "serverconfig.xml");
const logFile = (entry: ServerEntry) => path.join(entry.folder, "7days.log");

const xml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Sets properties by name, adding the ones that are not there or commented out. */
export function withProperties(original: string, values: Record<string, string>): string {
  let text = original.replace(/<!--[\s\S]*?-->/g, "");
  if (!text.includes("</ServerSettings>")) text = '<?xml version="1.0"?>\n<ServerSettings>\n</ServerSettings>\n';
  for (const [name, value] of Object.entries(values)) {
    const line = `<property name="${name}" value="${xml(value)}" />`;
    const present = new RegExp(`<property\\s+name="${name}"\\s+value="[^"]*"\\s*/>`);
    text = present.test(text)
      ? text.replace(present, () => line)
      : text.replace("</ServerSettings>", () => `  ${line}\n</ServerSettings>`);
  }
  return text;
}

export const propertiesOf = (name: string, saves: string, config: HostedConfig): Record<string, string> => ({
  ServerName: asciiName(name),
  ServerDescription: "",
  ServerWebsiteURL: "",
  ServerPassword: config.password ?? "",
  ServerPort: String(config.port),
  // Not in the public list: the address is how friends find it.
  ServerVisibility: "0",
  ServerMaxPlayerCount: String(MAX_PLAYERS),
  WebDashboardEnabled: "false",
  TelnetEnabled: "true",
  TelnetPort: String(config.controlPort),
  TelnetPassword: "",
  TerminalWindowEnabled: "false",
  UserDataFolder: saves,
  GameName: "Hearthost",
  GameDifficulty: DIFFICULTY[config.preset] ?? "1",
});

/** Only answered with a total once the world has loaded. */
const TOTAL = /^Total of (\d+) in the game/m;

export function readPlayers(state: GameState, answer: string): void {
  if (!TOTAL.test(answer)) throw new Error("Not a list of players");
  state.ready = true;
  state.names = new Map(
    answer.split(/\r?\n/).flatMap((line) => {
      const found = /^\d+\. id=(\d+), (.+?), pos=\(/.exec(line);
      return found ? [[found[1], found[2]] as [string, string]] : [];
    })
  );
}

export const sevenDays: HostedGame = {
  id: "7-days-to-die",
  label: "7 Days to Die",
  presets: ["easy", "normal", "hard", "expert"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: "7days", protocol: "udp", count: 4, byIp: true },
  routerPorts: ({ port }) => [
    { protocol: "TCP", from: port! },
    { protocol: "UDP", from: port!, to: port! + 3 },
  ],
  commands: false,
  downloadMb: 16_000,
  neededBytes: 20 * 1024 ** 3,
  minimumMemoryMb: 8_000,
  roomyMemoryMb: 16_000,
  untested: true,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(26900, 5, others, async (port) => (await isTcpFree(port)) && (await isUdpFree(port))),
    controlPort: await freePort(8081, 1, others, isTcpFree),
    password: newPassword(name),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const original = await fsp.readFile(path.join(app.dir(), "serverconfig.xml"), "utf-8").catch(() => "");
    const settings = withProperties(original, propertiesOf(entry.name, saveDir(entry), entry.hosted!));
    await fsp.mkdir(saveDir(entry), { recursive: true });
    await fsp.writeFile(settingsFile(entry), settings, "utf-8");
    await fsp.rm(logFile(entry), { force: true });
    return {
      command: path.join(app.dir(), "7DaysToDieServer.exe"),
      args: [
        ...["-logfile", logFile(entry)],
        "-quit",
        "-batchmode",
        "-nographics",
        `-configfile=${settingsFile(entry)}`,
        "-dedicated",
      ],
      cwd: app.dir(),
      // The game the server belongs to.
      env: { SteamAppId: "251570", SteamGameId: "251570" },
    };
  },
  logFile,
  read: () => undefined,
  probe: async (entry, state) => readPlayers(state, await telnet(entry.hosted!.controlPort!, ["lp"], TOTAL)),
  stopsWhileLoading: false,
  worldFile: /^Saves[\\/].*main\.ttw$/,
  // Saves on the way out, and is asked again while it is still there.
  askToStop: async (_pid, _type, entry) => {
    const port = entry.hosted!.controlPort!;
    await telnet(port, ["saveworld"], /World saved/i, 15_000).catch(() => undefined);
    // It hangs up instead of answering.
    await telnet(port, ["shutdown"], /(?!)/).catch(() => undefined);
  },
  saveNow: async (entry) => void (await telnet(entry.hosted!.controlPort!, ["saveworld"], /World saved/i, 20_000)),
};
