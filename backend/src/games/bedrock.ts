import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { extractZip } from "../files/zip";
import { downloadFile } from "../servers/http-download";
import type { ReportProgress } from "../servers/install-progress";
import { writeProperties } from "../servers/properties";
import { GameError, onWindows, plainName, saveDir, type GameState, type HostedGame } from "./game";
import { ensureGamesDir, freePort, gamesDir, isTcpFree, isUdpFree, linkFolder, withStaging } from "./game-files";
import type { HostedConfig, ServerEntry } from "../types";

const execFileAsync = promisify(execFile);

/**
 * Running Mojang's own server for the Minecraft of phones, tablets and Windows.
 *
 * It looks for everything beside its own program, whatever folder it is started
 * from, and writes its worlds there too. So every server gets a folder with a
 * second name for the one downloaded program, and links to what they share.
 *
 * Since version 1.26.60 of the game players come in two steps on the same port
 * number: they ask over TCP where to go, and then play over UDP. What they are
 * told is the server's own address, so one behind a router has to know what it
 * is called outside.
 */

const LINKS_URL = "https://net-secondary.web.minecraft-services.net/api/v1.0/download/links";
const ZIP_RE = /^https:\/\/www\.minecraft\.net\/bedrockdedicatedserver\/bin-win\/bedrock-server-([\d.]+)\.zip$/;
const EXE = "bedrock_server.exe";
const SHARED = ["behavior_packs", "resource_packs", "definitions", "config", "data"];
const COPIED = ["packetlimitconfig.json", "profanity_filter.wlist"];
const DIFFICULTIES = ["peaceful", "easy", "normal", "hard"];
const MAX_PLAYERS = 10;

const programsDir = () => path.join(gamesDir(), "minecraft-bedrock");
/** What a server is started from; its world is in the save folder like any other. */
const programDir = (entry: ServerEntry) => path.join(entry.folder, "program");
export const bedrockProperties = (entry: ServerEntry) => path.join(programDir(entry), "server.properties");
export const allowlistFile = (entry: ServerEntry) => path.join(programDir(entry), "allowlist.json");

export function newerFirst(a: string, b: string): number {
  const [left, right] = [a.split(".").map(Number), b.split(".").map(Number)];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if ((left[i] ?? 0) !== (right[i] ?? 0)) return (right[i] ?? 0) - (left[i] ?? 0);
  }
  return 0;
}

/** The versions here that arrived whole, newest first. */
function versionsHere(): string[] {
  try {
    return fs
      .readdirSync(programsDir())
      .filter((name) => /^[\d.]+$/.test(name) && fs.existsSync(path.join(programsDir(), name, EXE)))
      .sort(newerFirst);
  } catch {
    return [];
  }
}

/** Where the newest one is; an address anywhere else is not followed. */
export function newestDownload(answer: unknown): { url: string; version: string } | null {
  const links = (answer as { result?: { links?: { downloadType?: unknown; downloadUrl?: unknown }[] } } | null)?.result
    ?.links;
  const url = Array.isArray(links) && links.find((link) => link?.downloadType === "serverBedrockWindows")?.downloadUrl;
  const version = typeof url === "string" ? ZIP_RE.exec(url)?.[1] : undefined;
  return version ? { url: url as string, version } : null;
}

/** Nothing is published to compare the file with, but Microsoft signs it. */
async function assertSigned(exe: string): Promise<void> {
  const { stdout } = await execFileAsync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$s = Get-AuthenticodeSignature -LiteralPath $env:HEARTHOST_FILE; \"$($s.Status)|$($s.SignerCertificate.Subject)\"",
    ],
    { windowsHide: true, timeout: 60_000, env: { ...process.env, HEARTHOST_FILE: exe } }
  );
  if (!/^Valid\|.*O=Microsoft Corporation(?:,|$)/.test(stdout.trim())) {
    throw new GameError("A letöltött Bedrock-szerveren nincs rajta a Microsoft aláírása, ezért nem indítható el.");
  }
}

async function fetchVersion(url: string, version: string, report?: ReportProgress): Promise<void> {
  await ensureGamesDir();
  await withStaging(async (staging) => {
    const zip = path.join(staging, "server.zip");
    await downloadFile(url, zip, { onProgress: (received, total) => report?.("server", received, total) });
    const unpacked = path.join(staging, "server");
    await extractZip(zip, unpacked);
    await assertSigned(path.join(unpacked, EXE));
    // Moved into place last, so a folder with a version for a name is complete.
    await fsp.mkdir(programsDir(), { recursive: true });
    await fsp.rm(path.join(programsDir(), version), { recursive: true, force: true });
    await fsp.rename(unpacked, path.join(programsDir(), version));
    for (const old of versionsHere().filter((other) => other !== version)) {
      await fsp.rename(path.join(programsDir(), old), path.join(staging, `old-${old}`)).catch(() => undefined);
    }
  });
}

let updating: Promise<void> | null = null;

/** Phones update themselves and then refuse an older server, so this matters. */
function update(report?: ReportProgress): Promise<void> {
  updating ??= (async () => {
    report?.("server");
    try {
      const answer = await fetch(LINKS_URL, {
        headers: { "User-Agent": "hearthost" },
        signal: AbortSignal.timeout(10_000),
      });
      const newest = newestDownload(await answer.json());
      if (!newest) throw new GameError("A Mojang nem mondta meg, melyik a legújabb Bedrock-szerver.");
      if (!versionsHere().includes(newest.version)) await fetchVersion(newest.url, newest.version, report);
    } catch (err) {
      if (versionsHere().length === 0) {
        if (err instanceof GameError) throw err;
        console.error("[bedrock] Download failed:", err);
        throw new GameError("A Bedrock-szervert nem sikerült letölteni. Ellenőrizd az internetet, és próbáld újra.");
      }
      console.error("[bedrock] Update failed, starting with what is installed:", err);
    }
  })().finally(() => {
    updating = null;
  });
  return updating;
}

export function settingsOf(name: string, config: HostedConfig): Record<string, string> {
  const [address = "", port = String(config.port)] = config.publicAddress?.split(":") ?? [];
  return {
    // The list of servers takes a semicolon for the end of the name.
    "server-name": plainName(name).replace(/;/g, ""),
    "server-port": String(config.port),
    difficulty: config.preset,
    "level-name": "world",
    "server-public-ip": address,
    "server-udp-ports": address ? `${port}:${config.port}` : String(config.port),
  };
}

/** What a new server starts with; changed by hand, it stays that way. */
const FIRST_SETTINGS = {
  "allow-list": "true",
  "online-mode": "true",
  "max-players": String(MAX_PLAYERS),
  // 32 is made for a machine that does nothing else.
  "view-distance": "12",
};

/** The same file under a second name, or a copy where that cannot be done. */
async function linkFile(from: string, to: string): Promise<void> {
  const [source, there] = await Promise.all([fsp.stat(from), fsp.stat(to).catch(() => null)]);
  if (there?.size === source.size && there.mtimeMs === source.mtimeMs) return;
  await fsp.rm(to, { force: true });
  await fsp.link(from, to).catch(async () => {
    await fsp.copyFile(from, to);
    await fsp.utimes(to, source.atime, source.mtime);
  });
}

async function furnish(entry: ServerEntry, version: string): Promise<void> {
  const here = programDir(entry);
  const shared = path.join(programsDir(), version);
  await fsp.mkdir(here, { recursive: true });
  await linkFile(path.join(shared, EXE), path.join(here, EXE));
  for (const folder of SHARED) await linkFolder(path.join(here, folder), path.join(shared, folder));
  await linkFolder(path.join(here, "worlds"), path.join(saveDir(entry), "worlds"));
  for (const file of COPIED) await fsp.copyFile(path.join(shared, file), path.join(here, file)).catch(() => undefined);

  const settings = bedrockProperties(entry);
  const isNew = !fs.existsSync(settings);
  if (isNew) await fsp.copyFile(path.join(shared, "server.properties"), settings);
  writeProperties(settings, { ...(isNew ? FIRST_SETTINGS : {}), ...settingsOf(entry.name, entry.hosted!) });
  if (!fs.existsSync(allowlistFile(entry))) await fsp.writeFile(allowlistFile(entry), "[]");
}

/** "[2026-12-28 12:47:14:783 INFO] Server started." */
const PREFIX = /^\[[^\]]+\] /;

export function readLine(state: GameState, raw: string): void {
  const line = raw.replace(PREFIX, "").trim();
  if (line === "Server started.") state.ready = true;
  if (line === "Server stop requested.") state.quitting = true;
  const moved = /^Player (connected|disconnected): (.{1,40}?), xuid: (\d*)/.exec(line);
  if (!moved) return;
  const [, how, name, xuid] = moved;
  if (how === "connected") state.names.set(xuid || name, name);
  else state.names.delete(xuid || name);
}

export const bedrock: HostedGame = {
  id: "minecraft-bedrock",
  label: "Minecraft Bedrock",
  presets: DIFFICULTIES,
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: "nethernet-with-signaling", protocol: "both" },
  announces: true,
  routerPorts: ({ port }) => [
    { protocol: "TCP", from: port! },
    { protocol: "UDP", from: port! },
  ],
  commands: true,
  licence: "https://aka.ms/MinecraftEULA",
  downloadMb: 95,
  neededBytes: 1024 ** 3,
  roomyMemoryMb: 5_000,

  supported: onWindows,
  installed: () => versionsHere().length > 0,
  update,
  newConfig: async (_name, preset, others) => ({
    preset,
    port: await freePort(19132, 1, others, async (port) => (await isTcpFree(port)) && (await isUdpFree(port))),
  }),
  assertConfig: () => undefined,
  launch: async (entry) => {
    const [version] = versionsHere();
    if (!version) throw new GameError("A Bedrock-szerver nincs letöltve.");
    await furnish(entry, version);
    return { command: path.join(programDir(entry), EXE), args: [], cwd: programDir(entry), env: {} };
  },
  read: readLine,
  // It reads the command when it gets there.
  stopsWhileLoading: true,
  worldFile: /^worlds[\\/]world[\\/]level\.dat$/,
  // Copied while it runs, its database would be of two different moments.
  savesOnClose: true,
  askToStop: async (_pid, type) => type("stop"),
  joinsOverHttp: true,
};

