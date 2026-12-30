import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { extractZip } from "../files/zip";
import { downloadFile, fetchJson } from "../servers/http-download";
import type { ReportProgress } from "../servers/install-progress";
import { assertSimplePassword, GameError, newPassword, onWindows, plainName, saveDir, type GameState, type HostedGame } from "./game";
import { freePort, gamesDir, isTcpFree, isUdpFree, withStaging } from "./game-files";
import { versionedApp } from "./versioned-app";
import type { HostedConfig, ServerEntry } from "../types";

const execFileAsync = promisify(execFile);

/**
 * Running a Vintage Story server, on Windows.
 *
 * From the makers' own site, which lists every version with a checksum. It is
 * written for Microsoft's .NET, which few computers have, so that is fetched
 * too: as a folder of its own, with nothing installed into Windows.
 */

const VERSIONS_URL = "https://api.vintagestory.at/stable.json";
const FILES_URL = "https://cdn.vintagestory.at/gamefiles/stable/";
const EXE = "VintagestoryServer.exe";
const MAX_PLAYERS = 16;

async function assertHash(file: string, algorithm: "md5" | "sha512", expected: string): Promise<void> {
  const hash = crypto.createHash(algorithm);
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  if (hash.digest("hex") === expected.toLowerCase()) return;
  await fsp.rm(file, { force: true });
  throw new GameError("A letöltött fájl ellenőrzőösszege nem egyezik. A fájl törölve, próbáld újra.");
}

const numbers = (version: string) => version.split(".").map(Number);
const later = (a: string, b: string) => numbers(b).reduce((sum, n, i) => sum || n - numbers(a)[i], 0);

/** The newest finished version that has a server for Windows. */
export function newestServer(answer: unknown): { version: string; url: string; md5: string } | null {
  if (typeof answer !== "object" || answer === null) return null;
  const versions = Object.keys(answer).filter((version) => /^\d+\.\d+\.\d+$/.test(version));
  for (const version of versions.sort(later)) {
    const file = (answer as Record<string, { windowsserver?: { filename?: unknown; md5?: unknown } }>)[version]?.windowsserver;
    const name = String(file?.filename ?? "");
    const md5 = String(file?.md5 ?? "");
    if (/^[\w.-]+\.zip$/.test(name) && /^[0-9a-f]{32}$/i.test(md5)) return { version, url: FILES_URL + name, md5 };
  }
  return null;
}

/** Which .NET a server was made for: "10", out of a note beside it. */
function neededDotnet(): string | null {
  try {
    const note = fs.readFileSync(path.join(app.dir()!, "VintagestoryServer.runtimeconfig.json"), "utf-8");
    return /"version":\s*"(\d+)\.\d/.exec(note)?.[1] ?? null;
  } catch {
    return null;
  }
}
const dotnetDir = (major: string) => path.join(gamesDir(), `dotnet-${major}`);
const dotnetHere = (major: string | null) => major !== null && fs.existsSync(path.join(dotnetDir(major), "dotnet.exe"));

interface DotnetReleases {
  "latest-runtime"?: string;
  releases?: { runtime?: { version?: string; files?: { name?: string; url?: string; hash?: string }[] } }[];
}

export function newestDotnet(answer: DotnetReleases): { url: string; sha512: string } | null {
  const release = answer.releases?.find(({ runtime }) => runtime?.version === answer["latest-runtime"]);
  const file = release?.runtime?.files?.find(({ name }) => name === "dotnet-runtime-win-x64.zip");
  if (!file?.url?.startsWith("https://builds.dotnet.microsoft.com/") || !/^[0-9a-f]{128}$/i.test(file.hash ?? "")) return null;
  return { url: file.url, sha512: file.hash! };
}

async function ensureDotnet(report?: ReportProgress): Promise<void> {
  const major = neededDotnet();
  if (dotnetHere(major)) return;
  const index = `https://builds.dotnet.microsoft.com/dotnet/release-metadata/${major}.0/releases.json`;
  const found = major && newestDotnet(await fetchJson<DotnetReleases>(index));
  if (!found) throw new GameError("Nem található a Vintage Story szerveréhez való .NET.");
  await withStaging(async (staging) => {
    const zip = path.join(staging, "dotnet.zip");
    await downloadFile(found.url, zip, { onProgress: (received, total) => report?.("server", received, total) });
    await assertHash(zip, "sha512", found.sha512);
    const unpacked = path.join(staging, "dotnet");
    await extractZip(zip, unpacked);
    await fsp.rm(dotnetDir(major), { recursive: true, force: true });
    await fsp.rename(unpacked, dotnetDir(major));
  });
}

const app = versionedApp({
  folder: "vintage-story",
  label: "Vintage Story",
  exe: EXE,
  newest: async () => {
    const newest = newestServer(await fetchJson(VERSIONS_URL));
    return (
      newest && {
        version: newest.version,
        fetch: async (target, staging, report) => {
          const zip = path.join(staging, "server.zip");
          await downloadFile(newest.url, zip, { onProgress: (received, total) => report?.("server", received, total) });
          await assertHash(zip, "md5", newest.md5);
          await extractZip(zip, target);
        },
      }
    );
  },
  alongside: ensureDotnet,
  complete: () => dotnetHere(neededDotnet()),
});

const worldFile = (entry: ServerEntry) => path.join(saveDir(entry), "Saves", "default.vcdbs");

/** Its settings, or null while there are none it would start with. */
export function readSettings(text: string): Record<string, unknown> | null {
  try {
    const settings = JSON.parse(text.replace(/^\uFEFF/, "")) as Record<string, unknown> | null;
    // Without the roles it stops at once, and it does not fill them in.
    return Array.isArray(settings?.Roles) ? settings : null;
  } catch {
    return null;
  }
}

/** The same settings with ours put in. */
export function withSettings(settings: Record<string, unknown>, name: string, saves: string, config: HostedConfig): string {
  return JSON.stringify(
    {
      ...settings,
      ServerName: plainName(name),
      Port: config.port,
      Password: config.password,
      MaxClients: MAX_PLAYERS,
      AdvertiseServer: false,
      Upnp: false,
      // 1 is off. Otherwise it lets in only those on a list, password or not.
      WhitelistMode: 1,
      // It is kept in full, so it would point to where the server used to be.
      WorldConfig: { ...(settings.WorldConfig as object), SaveFileLocation: path.join(saves, "Saves", "default.vcdbs") },
    },
    null,
    2
  );
}

/** "30.12.2026 14:48:49 [Server Event] …" */
export function readLine(state: GameState, line: string): void {
  const event = /^\S+ [\d:]+(?: [AP]M)? \[Server (?:Event|Notification)\] (.*)$/.exec(line)?.[1];
  if (!event) return;
  if (event.startsWith("Dedicated Server now running on Port ")) state.ready = true;
  if (event.startsWith("Server stop requested")) state.quitting = true;
  const joined = /^(\S+) \S+ joins\.$/.exec(event);
  if (joined) state.names.set(joined[1], joined[1]);
  const left = /^Player (\S+) left\.$/.exec(event);
  if (left) state.names.delete(left[1]);
}

export const vintageStory: HostedGame = {
  id: "vintage-story",
  label: "Vintage Story",
  presets: ["normal"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  // It uses UDP as well, and does without where it does not get through.
  tunnel: { type: null, protocol: "tcp" },
  routerPorts: ({ port }) => [
    { protocol: "TCP", from: port! },
    { protocol: "UDP", from: port! },
  ],
  commands: true,
  downloadMb: 100,
  neededBytes: 2 * 1024 ** 3,
  roomyMemoryMb: 8_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(42420, 1, others, async (port) => (await isTcpFree(port)) && (await isUdpFree(port))),
    password: newPassword(name),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const dir = app.dir();
    const major = neededDotnet();
    if (!dir || !major) throw new GameError("A Vintage Story szervere nincs letöltve.");
    const save = saveDir(entry);
    const file = path.join(save, "serverconfig.json");
    await fsp.mkdir(save, { recursive: true });
    const env = { DOTNET_ROOT: dotnetDir(major) };
    const read = async () => readSettings(await fsp.readFile(file, "utf-8").catch(() => ""));
    let settings = await read();
    if (!settings) {
      // It writes a full set of its own, and closes.
      await execFileAsync(path.join(dir, EXE), ["--dataPath", save, "--genconfig"], {
        cwd: dir,
        env: { ...process.env, ...env },
        windowsHide: true,
        timeout: 60_000,
      }).catch((err) => console.error("[vintage-story] Could not make the settings:", err));
      settings = await read();
    }
    if (!settings) throw new GameError("A Vintage Story szervere nem tudta elkészíteni a beállításait.");
    await fsp.writeFile(file, withSettings(settings, entry.name, save, entry.hosted!), "utf-8");
    return {
      command: path.join(dir, EXE),
      args: ["--dataPath", save, "--logPath", path.join(entry.folder, "logs")],
      cwd: dir,
      env,
      // It waits for both signs of a Windows line's end, which this brings.
      inputEncoding: "utf-8",
    };
  },
  read: readLine,
  stopsWhileLoading: false,
  worldFile: /^Saves[\\/]default\.vcdbs$/,
  // It saves on the way out.
  askToStop: async (_pid, type) => type("/stop"),
  saveNow: async (entry, type) => {
    // What is new goes to a file beside the world first.
    const written = () => fs.statSync(`${worldFile(entry)}-wal`, { throwIfNoEntry: false })?.mtimeMs;
    const before = written();
    type("/autosavenow");
    for (let i = 0; i < 40 && written() === before; i++) await new Promise((r) => setTimeout(r, 500));
    await new Promise((r) => setTimeout(r, 3_000));
  },
};
