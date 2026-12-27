import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { extractZip } from "../files/zip";
import { downloadFile } from "../servers/http-download";
import type { ReportProgress } from "../servers/install-progress";
import { assertSha256 } from "../servers/java-runtime";
import {
  assertPassword,
  GameError,
  newPassword,
  onWindows,
  plainName,
  saveDir,
  type GameState,
  type HostedGame,
} from "./game";
import { ensureGamesDir, freePort, gamesDir, isTcpFree, withStaging } from "./game-files";
import type { HostedConfig, ServerEntry } from "../types";

const execFileAsync = promisify(execFile);

/**
 * Running a Terraria server, on Windows.
 *
 * It comes from terraria.org rather than Steam, and friends join by address, so
 * getting one from outside goes through the same tunnel Minecraft uses.
 *
 * The server needs Microsoft's XNA, which the game installs and a computer
 * without the game does not have. Installing it asks for an administrator; its
 * libraries lying next to the program do just as well, and an "administrative
 * install" is Windows' own way of taking them out of the package.
 */

const NAMES_URL = "https://terraria.org/api/get/dedicated-servers-names";
const ZIP_URL = "https://terraria.org/api/download/pc-dedicated-server/";
const XNA_URL =
  "https://download.microsoft.com/download/5/3/A/53A804C8-EC78-43CD-A0F0-2FB4D45603D3/xnafx40_redist.msi";
const XNA_SHA256 = "2b03c130c4bb5f106b9619bea8150201f7e982709cfe9a0cc8bde75ff0a83b27";

const DIFFICULTIES = ["classic", "expert", "master", "journey"];

const terrariaDir = () => path.join(gamesDir(), "terraria");
const exeOf = (version: string) => path.join(terrariaDir(), version, "TerrariaServer.exe");

/** The versions here that arrived whole, newest first. */
function versionsHere(): string[] {
  try {
    return fs
      .readdirSync(terrariaDir())
      .filter((name) => /^\d+$/.test(name) && fs.existsSync(exeOf(name)))
      .sort((a, b) => Number(b) - Number(a));
  } catch {
    return [];
  }
}

/** The number in "terraria-server-1462.zip"; anything else is not asked for. */
export function newestVersion(names: unknown): string | null {
  if (!Array.isArray(names)) return null;
  const versions = names.flatMap((name) => /^terraria-server-(\d{4,6})\.zip$/.exec(String(name))?.[1] ?? []);
  return versions[0] ?? null;
}

async function fetchXna(staging: string): Promise<string[]> {
  const msi = path.join(staging, "xna.msi");
  await downloadFile(XNA_URL, msi);
  await assertSha256(msi, XNA_SHA256);
  const unpacked = path.join(staging, "xna");
  // Quoted by hand: msiexec reads its own command line and wants the quotes
  // around the value only.
  await execFileAsync("msiexec.exe", ["/a", `"${msi}"`, "/qn", `TARGETDIR="${unpacked}"`], {
    windowsHide: true,
    windowsVerbatimArguments: true,
    timeout: 120_000,
  });
  const files = await fsp.readdir(unpacked, { recursive: true });
  return files
    .filter((file) => /^(?:Microsoft\.Xna\.Framework.*|msvc[pr]100)\.dll$/i.test(path.basename(file)))
    .map((file) => path.join(unpacked, file));
}

async function fetchVersion(version: string, report?: ReportProgress): Promise<void> {
  await ensureGamesDir();
  await withStaging(async (staging) => {
    const zip = path.join(staging, "server.zip");
    await downloadFile(`${ZIP_URL}terraria-server-${version}.zip`, zip, {
      onProgress: (received, total) => report?.("server", received, total),
    });
    const unpacked = path.join(staging, "server");
    await extractZip(zip, unpacked);
    const windows = path.join(unpacked, version, "Windows");
    if (!fs.existsSync(path.join(windows, "TerrariaServer.exe"))) {
      throw new GameError("A letöltött csomagban nincs benne a Terraria windowsos szervere.");
    }
    for (const file of await fetchXna(staging)) await fsp.copyFile(file, path.join(windows, path.basename(file)));
    // Moved into place last, so a folder with a number for a name is complete.
    await fsp.mkdir(terrariaDir(), { recursive: true });
    await fsp.rm(path.join(terrariaDir(), version), { recursive: true, force: true });
    await fsp.rename(windows, path.join(terrariaDir(), version));
    // Moving one that is in use fails as a whole, so nothing is half deleted.
    for (const old of versionsHere().filter((other) => other !== version)) {
      await fsp.rename(path.join(terrariaDir(), old), path.join(staging, `old-${old}`)).catch(() => undefined);
    }
  });
}

let updating: Promise<void> | null = null;

function update(report?: ReportProgress): Promise<void> {
  updating ??= (async () => {
    report?.("server");
    try {
      const answer = await fetch(NAMES_URL, {
        headers: { "User-Agent": "hearthost" },
        signal: AbortSignal.timeout(10_000),
      });
      const version = newestVersion(await answer.json());
      if (!version) throw new GameError("A terraria.org nem mondta meg, melyik a legújabb szerver.");
      if (!versionsHere().includes(version)) await fetchVersion(version, report);
    } catch (err) {
      if (versionsHere().length === 0) {
        if (err instanceof GameError) throw err;
        console.error("[terraria] Download failed:", err);
        throw new GameError("A Terraria szerverét nem sikerült letölteni. Ellenőrizd az internetet, és próbáld újra.");
      }
      console.error("[terraria] Update failed, starting with what is installed:", err);
    }
  })().finally(() => {
    updating = null;
  });
  return updating;
}

const worldFile = (entry: ServerEntry) => path.join(saveDir(entry), "world.wld");
const settingsFile = (entry: ServerEntry) => path.join(entry.folder, "terraria.txt");

/** One "key=value" a line. No value may contain a line break of its own. */
export function settingsText(name: string, folder: string, config: HostedConfig): string {
  return [
    `world=${path.join(folder, "save", "world.wld")}`,
    // Makes a medium world when there is none yet, and does nothing otherwise.
    "autocreate=2",
    `worldname=${plainName(name).slice(0, 27)}`,
    `difficulty=${Math.max(0, DIFFICULTIES.indexOf(config.preset))}`,
    "maxplayers=8",
    `port=${config.port}`,
    `password=${config.password}`,
    `banlist=${path.join(folder, "banlist.txt")}`,
    "secure=1",
    // Opening the router is for the person to decide, not for this file.
    "upnp=0",
    // The answers are read by a program, so they have to be in one language.
    "language=en-US",
    "",
  ].join("\r\n");
}

/** It prints a prompt without a line break, so that starts the next line. */
const withoutPrompt = (line: string) => line.replace(/^(?:: )+/, "");

export function readLine(state: GameState, raw: string): void {
  const line = withoutPrompt(raw);
  if (line === "Server started") state.ready = true;
  if (line === "Saving before exit...") state.quitting = true;
  // Chat is printed as "<name> text", so it cannot be taken for one of these.
  if (line.startsWith("<")) return;
  const joined = /^(.{1,40}) has joined\.$/.exec(line);
  if (joined) state.names.set(joined[1], joined[1]);
  const left = /^(.{1,40}) has left\.$/.exec(line);
  if (left) state.names.delete(left[1]);
}

/** What the game says first: its kind of message, and "Terraria" with a number. */
export const isJoining = (data: Buffer): boolean => data[2] === 1 && /^Terraria\d+/.test(data.toString("latin1", 4));

/** The message that sends somebody away and shows them a text. */
export function turnAway(text: string): Buffer {
  const words = Buffer.from(text, "utf-8").subarray(0, 127);
  const message = Buffer.concat([Buffer.from([0, 0, 2, 0, words.length]), words]);
  message.writeUInt16LE(message.length);
  return message;
}

export const terraria: HostedGame = {
  id: "terraria",
  label: "Terraria",
  presets: DIFFICULTIES,
  defaultPreset: "classic",
  presetFixed: true,
  maxPlayers: 8,
  joinBy: "address",
  tunnel: { type: "terraria", protocol: "tcp" },
  commands: true,
  downloadMb: 60,
  neededBytes: 1024 ** 3,
  roomyMemoryMb: 5_000,

  supported: onWindows,
  installed: () => versionsHere().length > 0,
  update,
  newConfig: async (name, preset, others) => ({
    port: await freePort(7777, 1, others, isTcpFree),
    password: newPassword(name),
    preset,
  }),
  assertConfig: (name, config) => assertPassword(config.password, name),
  launch: async (entry) => {
    const [version] = versionsHere();
    if (!version) throw new GameError("A Terraria szervere nincs letöltve.");
    await fsp.mkdir(saveDir(entry), { recursive: true });
    await fsp.writeFile(settingsFile(entry), settingsText(entry.name, entry.folder, entry.hosted!), "utf-8");
    return {
      command: exeOf(version),
      args: ["-config", settingsFile(entry)],
      cwd: path.dirname(exeOf(version)),
      env: {},
      inputEncoding: "utf16le",
    };
  },
  read: readLine,
  // Building a world prints a line for every hundredth of a percent.
  isNoise: (line) => /\d%\s*$/.test(line),
  // It reads the command when it gets there.
  stopsWhileLoading: true,
  // Without a world file it is still building its first, which takes minutes
  // and has nothing in it yet.
  nothingToLose: (entry) => !fs.existsSync(worldFile(entry)),
  worldFile: /^world\.wld$/,
  askToStop: async (_pid, type) => type("exit"),
  wakesOn: isJoining,
  turnAway,
  saveNow: async (entry, type) => {
    const written = () => fs.statSync(worldFile(entry), { throwIfNoEntry: false })?.mtimeMs;
    const before = written();
    if (before === undefined) return;
    type("save");
    for (let i = 0; i < 60 && written() === before; i++) await new Promise((r) => setTimeout(r, 250));
    // It checks and copies the file afterwards.
    await new Promise((r) => setTimeout(r, 1000));
  },
};
