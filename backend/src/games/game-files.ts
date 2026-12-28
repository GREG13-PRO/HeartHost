import crypto from "node:crypto";
import dgram from "node:dgram";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { env } from "../config/env";
import { extractZip } from "../files/zip";
import { GameError, saveDir } from "./game";
import type { ServerEntry } from "../types";

const execFileAsync = promisify(execFile);

/** Where the games' own files live, and the few things all games do alike. */

const locationFile = () => path.join(env.dataDir, "games-folder.txt");

/** SteamCMD refuses to run from a path with any other letter in it. */
export const steamAccepts = (folder: string) => /^[\x20-\x7e]*$/.test(folder);

/**
 * Where the game files go: beside everything else, unless the path there has an
 * accented letter, as the home folder of most people called Gergő does.
 */
export function gamesDir(): string {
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
export async function ensureGamesDir(): Promise<void> {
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

/** Runs something in a folder that is gone afterwards, however it went. */
export async function withStaging<T>(work: (folder: string) => Promise<T>): Promise<T> {
  await ensureGamesDir();
  const staging = await fsp.mkdtemp(path.join(gamesDir(), "download-"));
  try {
    return await work(staging);
  } finally {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** A server's name inside the folder its game shares with the others. */
export const folderName = (serverId: string) => `hh-${serverId.replace(/-/g, "").slice(0, 12)}`;

/**
 * Makes a place inside a game's folder lead to a server's own.
 *
 * Some games only save inside their own folder. With this the world still ends
 * up beside the server it belongs to, where the backups look for it. Something
 * real in that place is moved aside, never deleted.
 */
export async function linkFolder(place: string, target: string): Promise<void> {
  await fsp.mkdir(target, { recursive: true });
  await fsp.mkdir(path.dirname(place), { recursive: true });
  const there = await fsp.lstat(place).catch(() => null);
  if (there?.isSymbolicLink()) await fsp.unlink(place);
  else if (there) await fsp.rename(place, `${place}-${Date.now()}`);
  await fsp.symlink(path.resolve(target), place, "junction");
}

// -------------------------------------------------------------------- ports

export function isUdpFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket("udp4");
    socket.once("error", () => socket.close(() => resolve(false)));
    socket.bind(port, "0.0.0.0", () => socket.close(() => resolve(true)));
  });
}

export function isTcpFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "0.0.0.0", () => server.close(() => resolve(true)));
  });
}

/** The first port from `first` that no server here has and nothing is using. */
export async function freePort(
  first: number,
  step: number,
  others: ServerEntry[],
  isFree: (port: number) => Promise<boolean>
): Promise<number> {
  const taken = new Set(
    others.flatMap(({ hosted, bedrock }) => [bedrock?.port, hosted?.port, hosted?.queryPort, hosted?.filePort, hosted?.controlPort])
  );
  for (let port = first; port < first + 200; port += step) {
    if (!taken.has(port) && (await isFree(port))) return port;
  }
  return first;
}

// ------------------------------------------------------------------ backups

/**
 * Puts a backed-up world back.
 *
 * Unpacking over the present one is not enough: Valheim numbers its saves and
 * would load the newest it finds. So the present world is moved aside, and kept
 * there in case this turns out to be the wrong backup.
 */
export async function restoreWorld(entry: ServerEntry, zipPath: string): Promise<void> {
  const staging = path.join(entry.folder, "restoring");
  const replaced = path.join(entry.folder, "replaced");
  await fsp.rm(staging, { recursive: true, force: true });
  try {
    await extractZip(zipPath, staging);
    const incoming = path.join(staging, "save");
    if (!fs.existsSync(incoming)) throw new GameError("Ebben a mentésben nincs ehhez a játékhoz való világ.");
    if (fs.existsSync(saveDir(entry))) {
      await fsp.rm(replaced, { recursive: true, force: true });
      await fsp.rename(saveDir(entry), replaced);
    }
    await fsp.rename(incoming, saveDir(entry));
  } finally {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
}
