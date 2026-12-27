import crypto from "node:crypto";
import dgram from "node:dgram";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { env } from "../config/env";
import { extractZip } from "../files/zip";
import { downloadFile } from "../servers/http-download";
import type { ReportProgress } from "../servers/install-progress";
import type { ServerEntry, ValheimConfig, ValheimPreset } from "../types";

const execFileAsync = promisify(execFile);

/**
 * Running a Valheim server, on Windows.
 *
 * The game's own files are fetched once with Valve's SteamCMD, which needs no
 * account for this, and shared by every Valheim server here: they are two
 * gigabytes and identical. A server's folder holds only its world, so a backup
 * is a copy of the world and nothing else.
 *
 * It always runs with crossplay. That way friends join with a six-digit code
 * through the game's own relay, and nobody has to touch a router.
 */

export class ValheimError extends Error {}

const SERVER_APP = "896660";
/** The game the server belongs to; the server refuses to start without it. */
const GAME_APP = "892970";
const STEAMCMD_URL = "https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip";
const FIRST_PORT = 2456;
/** What the download and the unpacking of it need, with room for a world. */
export const NEEDED_BYTES = 5 * 1024 ** 3;
/** SteamCMD that says nothing for this long is not going to. */
const STALLED_MS = 180_000;
const WORLD = "world";

export const PRESETS: ValheimPreset[] = ["casual", "easy", "normal", "hard", "hardcore"];

export const valheimSupported = () => process.platform === "win32" && process.arch === "x64";

const locationFile = () => path.join(env.dataDir, "games-folder.txt");

/** SteamCMD refuses to run from a path with any other letter in it. */
export const steamAccepts = (folder: string) => /^[\x20-\x7e]*$/.test(folder);

/**
 * Where the game files go: beside everything else, unless the path there has an
 * accented letter, as the home folder of most people called Gergő does.
 */
function gamesDir(): string {
  if (steamAccepts(env.dataDir)) return path.join(env.dataDir, "games");
  try {
    return fs.readFileSync(locationFile(), "utf-8").trim() || path.join(env.dataDir, "games");
  } catch {
    return path.join(env.dataDir, "games");
  }
}

/**
 * Makes that folder. The other place is ProgramData, which every account on the
 * computer may write to, so the name cannot be guessed beforehand and only this
 * account can change what is in it: programs are going to be run from there.
 */
async function ensureGamesDir(): Promise<void> {
  if (steamAccepts(env.dataDir) || fs.existsSync(locationFile())) {
    await fsp.mkdir(gamesDir(), { recursive: true });
    return;
  }
  const shared = process.env.ProgramData ?? "C:\\ProgramData";
  const folder = path.join(shared, `Hearthost-${crypto.randomBytes(8).toString("hex")}`);
  await fsp.mkdir(folder);
  const full = (who: string) => `${who}:(OI)(CI)F`;
  await execFileAsync(
    "icacls",
    [
      folder,
      "/inheritance:r",
      "/grant:r",
      full(`${process.env.USERDOMAIN}\\${process.env.USERNAME}`),
      // The system and the administrators, by number: their names are translated.
      full("*S-1-5-18"),
      full("*S-1-5-32-544"),
    ],
    { windowsHide: true }
  );
  await fsp.writeFile(locationFile(), folder, "utf-8");
}

/** The nearest folder that exists already, for asking how much room is left. */
export function gamesDrive(): string {
  return steamAccepts(env.dataDir) ? env.dataDir : (process.env.ProgramData ?? "C:\\ProgramData");
}

const gameDir = () => path.join(gamesDir(), "valheim");
const steamDir = () => path.join(gamesDir(), "steamcmd");
const serverExe = () => path.join(gameDir(), "valheim_server.exe");
const steamExe = () => path.join(steamDir(), "steamcmd.exe");

/** Everything a server owns: its world, and the lists of admins and bans. */
export const saveDir = (entry: ServerEntry) => path.join(entry.folder, "save");

// ----------------------------------------------------------------- settings

/** Short enough to read out over a call, without letters that look alike. */
export function newPassword(): string {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: 8 }, () => letters[crypto.randomInt(letters.length)]).join("");
}

/** The game refuses to start on these, with a message nobody would find. */
export function assertPassword(password: unknown, serverName: string): asserts password is string {
  if (typeof password !== "string" || !/^[!#-~]{5,32}$/.test(password) || password.startsWith("-")) {
    throw new ValheimError("A jelszó 5-32 karakter legyen, ékezet, szóköz és idézőjel nélkül.");
  }
  if (serverName.toLowerCase().includes(password.toLowerCase())) {
    throw new ValheimError("A jelszó nem szerepelhet a szerver nevében.");
  }
}

export function assertPreset(preset: unknown): asserts preset is ValheimPreset {
  if (!PRESETS.includes(preset as ValheimPreset)) throw new ValheimError("Ismeretlen nehézség.");
}

function isUdpFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket("udp4");
    socket.once("error", () => socket.close(() => resolve(false)));
    socket.bind(port, "0.0.0.0", () => socket.close(() => resolve(true)));
  });
}

/** It uses the port it is given and the one after it. */
export async function freeValheimPort(others: ServerEntry[]): Promise<number> {
  const taken = new Set(others.flatMap((entry) => (entry.valheim ? [entry.valheim.port] : [])));
  for (let port = FIRST_PORT; port < FIRST_PORT + 200; port += 2) {
    if (!taken.has(port) && (await isUdpFree(port)) && (await isUdpFree(port + 1))) return port;
  }
  return FIRST_PORT;
}

/** How the server is started. An array, so no name can add a switch of its own. */
export function launchArguments(name: string, id: string, saves: string, config: ValheimConfig): string[] {
  return [
    "-nographics",
    "-batchmode",
    "-name",
    name.replace(/^[-\s]+/, "").replace(/["\\\p{Cc}]/gu, "") || "Hearthost",
    "-port",
    String(config.port),
    "-world",
    WORLD,
    "-password",
    config.password,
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

export interface Launch {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

export function launchValheim(entry: ServerEntry): Launch {
  if (!entry.valheim) throw new ValheimError("Ennek a szervernek hiányoznak a beállításai.");
  return {
    command: serverExe(),
    args: launchArguments(entry.name, entry.id, saveDir(entry), entry.valheim),
    cwd: gameDir(),
    env: { SteamAppId: GAME_APP },
  };
}

// ----------------------------------------------------------------- the files

/** Whether SteamCMD considers the files complete: bit 4 is "fully installed". */
export function manifestComplete(manifest: string): boolean {
  const flags = /"StateFlags"\s+"(\d+)"/.exec(manifest);
  return flags !== null && (Number(flags[1]) & 4) !== 0;
}

function readManifest(): string {
  try {
    return fs.readFileSync(path.join(gameDir(), "steamapps", `appmanifest_${SERVER_APP}.acf`), "utf-8");
  } catch {
    return "";
  }
}

export function valheimInstalled(): boolean {
  return manifestComplete(readManifest()) && fs.existsSync(serverExe());
}

/** SteamCMD changes too often to pin a digest, so Valve's signature is checked. */
async function assertSignedByValve(file: string): Promise<void> {
  const { stdout } = await execFileAsync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$s = Get-AuthenticodeSignature -LiteralPath $env:HEARTHOST_FILE; \"$($s.Status)|$($s.SignerCertificate.Subject)\"",
    ],
    { windowsHide: true, timeout: 30_000, env: { ...process.env, HEARTHOST_FILE: file } }
  );
  if (!/^Valid\|.*\bO=Valve\b/.test(stdout.trim())) {
    throw new ValheimError("A letöltött SteamCMD aláírása nem a Valve-é. A fájl törölve.");
  }
}

async function ensureSteamCmd(): Promise<void> {
  if (fs.existsSync(steamExe())) return;
  await ensureGamesDir();
  const staging = await fsp.mkdtemp(path.join(gamesDir(), "download-"));
  try {
    const archive = path.join(staging, "steamcmd.zip");
    await downloadFile(STEAMCMD_URL, archive);
    const unpacked = path.join(staging, "steamcmd");
    await extractZip(archive, unpacked);
    await assertSignedByValve(path.join(unpacked, "steamcmd.exe"));
    await fsp.rm(steamDir(), { recursive: true, force: true });
    await fsp.rename(unpacked, steamDir());
  } finally {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** How much a download will write in all, out of Steam's own note about it. */
export function bytesToWrite(manifest: string): number | null {
  return Number(/"BytesToStage"\s+"(\d+)"/.exec(manifest)?.[1]) || null;
}

/**
 * Reports how much a program has written so far, about once a second.
 *
 * SteamCMD does print its progress, but holds it back until the end when nobody
 * is looking at it on a console, and it reserves the full size of every file
 * before it starts. What it has written is the one number that moves.
 */
function watchWrites(pid: number, onWritten: (bytes: number) => void): () => void {
  const watcher = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `while ($p = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}' -Property WriteTransferCount) { [Console]::Out.WriteLine($p.WriteTransferCount); Start-Sleep 1 }`,
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
  );
  watcher.stdout.on("data", (chunk: Buffer) => {
    const bytes = Number(chunk.toString().trim().split(/\s+/).pop());
    if (Number.isFinite(bytes)) onWritten(bytes);
  });
  watcher.on("error", () => undefined);
  return () => void watcher.kill();
}

function runSteamCmd(report?: ReportProgress): Promise<boolean> {
  return new Promise((resolve) => {
    // The folder is counted from where steamcmd.exe is.
    const child = spawn(
      steamExe(),
      ["+force_install_dir", "..\\valheim", "+login", "anonymous", "+app_update", SERVER_APP, "+quit"],
      { cwd: steamDir(), windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
    );
    let output = "";
    let stalled: NodeJS.Timeout;
    const alive = () => {
      clearTimeout(stalled);
      stalled = setTimeout(() => child.kill(), STALLED_MS);
    };
    alive();
    child.stdout.on("data", (chunk: Buffer) => {
      alive();
      output = (output + chunk.toString("utf-8")).slice(-16_384);
    });
    let last = 0;
    let total: number | null = null;
    const stopWatching = watchWrites(child.pid ?? 0, (written) => {
      if (written === last) return;
      last = written;
      alive();
      total ??= bytesToWrite(readManifest());
      if (total) report?.("server", Math.min(written, total), total);
    });
    const end = () => {
      stopWatching();
      clearTimeout(stalled);
      resolve(output.includes(`Success! App '${SERVER_APP}'`));
    };
    child.on("error", end);
    child.on("exit", end);
  });
}

let updating: Promise<void> | null = null;

/**
 * Fetches the server, or brings it up to date.
 *
 * Friends' games update by themselves, and a server on another version lets
 * none of them in, so this runs before every start. When it cannot be done -
 * no internet, Steam down for maintenance - what is there is good enough.
 */
export function updateValheim(report?: ReportProgress): Promise<void> {
  updating ??= (async () => {
    report?.("server");
    try {
      await ensureSteamCmd();
      // The first run only updates SteamCMD itself and then ends.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (await runSteamCmd(report)) return;
      }
      throw new ValheimError("A Valheim szerverét nem sikerült letölteni. Ellenőrizd az internetet, és próbáld újra.");
    } catch (err) {
      if (!valheimInstalled()) throw err;
      console.error("[valheim] Update failed, starting with what is installed:", err);
    }
  })().finally(() => {
    updating = null;
  });
  return updating;
}

// ------------------------------------------------------------------ backups

/**
 * Puts a backed-up world back.
 *
 * Unpacking over the present one would do nothing: every save gets a higher
 * number and the game loads the highest it finds. So the present world is moved
 * aside, and kept there in case this turns out to be the wrong backup.
 */
export async function restoreValheimWorld(entry: ServerEntry, zipPath: string): Promise<void> {
  const staging = path.join(entry.folder, "restoring");
  const replaced = path.join(entry.folder, "replaced");
  await fsp.rm(staging, { recursive: true, force: true });
  try {
    await extractZip(zipPath, staging);
    const incoming = path.join(staging, "save");
    if (!fs.existsSync(incoming)) throw new ValheimError("Ebben a mentésben nincs Valheim-világ.");
    if (fs.existsSync(saveDir(entry))) {
      await fsp.rm(replaced, { recursive: true, force: true });
      await fsp.rename(saveDir(entry), replaced);
    }
    await fsp.rename(incoming, saveDir(entry));
  } finally {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}
