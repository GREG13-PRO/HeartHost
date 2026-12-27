import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { extractZip } from "../files/zip";
import { downloadFile } from "../servers/http-download";
import type { ReportProgress } from "../servers/install-progress";
import { assertSha256 } from "../servers/java-runtime";
import {
  assertSimplePassword,
  GameError,
  newPassword,
  onWindows,
  plainName,
  saveDir,
  type GameState,
  type HostedGame,
} from "./game";
import { ensureGamesDir, freePort, gamesDir, isTcpFree, isUdpFree, withStaging } from "./game-files";
import { askHttp } from "./remote";
import type { ServerEntry } from "../types";

/**
 * Running a TeamSpeak 6 server, on Windows.
 *
 * From the makers' own releases on GitHub. Not pinned to one version: during
 * the beta the licence inside is renewed every two months, so an old one stops
 * working. Each is checked against the digest GitHub publishes for it, and
 * without one it is not used.
 *
 * The server prints nothing; what it says is in its log, and everything else is
 * asked over its WebQuery, which is told to listen on this computer only.
 */

const RELEASES_URL = "https://api.github.com/repos/teamspeak/teamspeak6-server/releases?per_page=5";
const ASSET = "teamspeak6-server-win-x64.zip";
/** What the server answers for a list with nothing in it. */
const EMPTY = 1281;

const programDir = () => path.join(gamesDir(), "teamspeak");
const exeOf = (version: string) => path.join(programDir(), version, "tsserver.exe");
const logsDir = (entry: ServerEntry) => path.join(entry.folder, "logs");

export interface Release {
  version: string;
  url: string;
  sha256: string;
}

const VERSION_RE = /^v\d+(?:\.\d+)*(?:-[a-z0-9]+(?:\.\d+)*)?$/;

/** The newest release with a Windows server in it. The address is made here. */
export function newestRelease(answer: unknown): Release | null {
  if (!Array.isArray(answer)) return null;
  for (const release of answer as { tag_name?: unknown; assets?: { name?: unknown; digest?: unknown }[] }[]) {
    const version = String(release.tag_name ?? "");
    const digest = String(release.assets?.find((asset) => asset.name === ASSET)?.digest ?? "");
    const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(digest)?.[1];
    if (!VERSION_RE.test(version) || !sha256) continue;
    return {
      version,
      url: `https://github.com/teamspeak/teamspeak6-server/releases/download/${version}/${ASSET}`,
      sha256: sha256.toLowerCase(),
    };
  }
  return null;
}

/** Written once a version has arrived whole. */
const currentFile = () => path.join(programDir(), "current.txt");
function currentVersion(): string | null {
  try {
    const version = fs.readFileSync(currentFile(), "utf-8").trim();
    return VERSION_RE.test(version) && fs.existsSync(exeOf(version)) ? version : null;
  } catch {
    return null;
  }
}

async function fetchRelease(release: Release, report?: ReportProgress): Promise<void> {
  await ensureGamesDir();
  await withStaging(async (staging) => {
    const zip = path.join(staging, "server.zip");
    await downloadFile(release.url, zip, {
      onProgress: (received, total) => report?.("server", received, total),
    });
    await assertSha256(zip, release.sha256);
    const unpacked = path.join(staging, "server");
    await extractZip(zip, unpacked);
    if (!fs.existsSync(path.join(unpacked, "tsserver.exe"))) {
      throw new GameError("A letöltött csomagban nincs benne a TeamSpeak szervere.");
    }
    const old = currentVersion();
    const target = path.join(programDir(), release.version);
    await fsp.mkdir(programDir(), { recursive: true });
    await fsp.rm(target, { recursive: true, force: true });
    await fsp.rename(unpacked, target);
    await fsp.writeFile(currentFile(), release.version, "utf-8");
    if (old && old !== release.version) {
      await fsp.rename(path.join(programDir(), old), path.join(staging, "old")).catch(() => undefined);
    }
  });
}

let updating: Promise<void> | null = null;

function update(report?: ReportProgress): Promise<void> {
  updating ??= (async () => {
    report?.("server");
    try {
      const answer = await fetch(RELEASES_URL, {
        headers: { "User-Agent": "hearthost" },
        signal: AbortSignal.timeout(10_000),
      });
      const release = newestRelease(await answer.json());
      if (!release) throw new GameError("Nem található ellenőrizhető TeamSpeak-szerver a GitHubon.");
      if (currentVersion() !== release.version) await fetchRelease(release, report);
    } catch (err) {
      if (!currentVersion()) {
        if (err instanceof GameError) throw err;
        console.error("[teamspeak] Download failed:", err);
        throw new GameError("A TeamSpeak szerverét nem sikerült letölteni. Ellenőrizd az internetet, és próbáld újra.");
      }
      console.error("[teamspeak] Update failed, starting with what is installed:", err);
    }
  })().finally(() => {
    updating = null;
  });
  return updating;
}

export function launchArguments(program: string, entry: ServerEntry): string[] {
  const { port, filePort, controlPort, adminPassword } = entry.hosted!;
  return [
    // Ticked by whoever made the server; without that there is none.
    "--accept-license=1",
    "--no-password-dialog=1",
    `--default-voice-port=${port}`,
    `--filetransfer-port=${filePort}`,
    "--query-http-enable=1",
    "--query-http-ip=127.0.0.1",
    `--query-http-port=${controlPort}`,
    "--query-http-allow-guest=0",
    `--query-admin-api-key=${adminPassword}`,
    `--db-sql-path=${path.join(program, "sql")}`,
    `--log-path=${logsDir(entry)}`,
  ];
}

interface Answer {
  body?: Record<string, unknown>[];
  status?: { code?: number; message?: string };
}

async function query(entry: ServerEntry, command: string, body: unknown = {}): Promise<Record<string, unknown>[]> {
  const { controlPort, adminPassword } = entry.hosted!;
  const answer = (await askHttp(`http://127.0.0.1:${controlPort}/${command}`, {
    method: "POST",
    headers: { "x-api-key": adminPassword! },
    body,
  })) as Answer | null;
  const code = answer?.status?.code;
  if (code === EMPTY) return [];
  if (code !== 0) throw new Error(`TeamSpeak: ${answer?.status?.message ?? "?"}`);
  return Array.isArray(answer?.body) ? answer.body : [];
}

/** The voice server inside, found by the port it was given. */
const voice = (entry: ServerEntry, command: string, body?: unknown) =>
  query(entry, `byport/${entry.hosted!.port}/${command}`, body);

export async function probe(entry: ServerEntry, state: GameState): Promise<void> {
  const clients = await voice(entry, "clientlist");
  if (!state.ready) {
    // Name and password live in its database, so a change is told to it here.
    await voice(entry, "serveredit", {
      virtualserver_name: plainName(entry.name).slice(0, 40),
      virtualserver_password: entry.hosted!.password,
    });
    state.ready = true;
  }
  state.names = new Map(
    clients
      // The others are programs like this one.
      .filter((client) => String(client.client_type) === "0")
      .map((client) => [String(client.clid), String(client.client_nickname ?? "?")])
  );
  // Gone from the list once somebody has used it.
  const keys = await voice(entry, "privilegekeylist").catch(() => []);
  const key = keys.find((candidate) => String(candidate.token_type) === "0")?.token;
  state.ownerKey = typeof key === "string" && key ? key : null;
}

export const teamspeak: HostedGame = {
  id: "teamspeak",
  label: "TeamSpeak",
  presets: ["normal"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: 32,
  joinBy: "address",
  // Only the voice: sending files is TCP, which is not free there.
  tunnel: { type: null, protocol: "udp" },
  routerPorts: ({ port, filePort }) => [
    { protocol: "UDP", from: port! },
    { protocol: "TCP", from: filePort! },
  ],
  commands: false,
  downloadMb: 20,
  neededBytes: 1024 ** 3,
  roomyMemoryMb: 0,
  untested: true,
  licence: "https://github.com/teamspeak/teamspeak6-server/blob/main/LICENSE.md",

  supported: onWindows,
  installed: () => currentVersion() !== null,
  update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(9987, 1, others, isUdpFree),
    filePort: await freePort(30033, 1, others, isTcpFree),
    controlPort: await freePort(10080, 1, others, isTcpFree),
    password: newPassword(name),
    adminPassword: crypto.randomBytes(20).toString("hex"),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const version = currentVersion();
    if (!version) throw new GameError("A TeamSpeak szervere nincs letöltve.");
    await fsp.mkdir(saveDir(entry), { recursive: true });
    // Only this run's, so that there is one file to follow.
    await fsp.rm(logsDir(entry), { recursive: true, force: true });
    await fsp.mkdir(logsDir(entry), { recursive: true });
    return {
      command: exeOf(version),
      args: launchArguments(path.dirname(exeOf(version)), entry),
      // It puts its database and the files people share where it is started.
      cwd: saveDir(entry),
      env: {},
    };
  },
  logFile: (entry) => {
    try {
      const name = fs.readdirSync(logsDir(entry)).find((file) => file.endsWith("_0.log"));
      return name ? path.join(logsDir(entry), name) : null;
    } catch {
      return null;
    }
  },
  read: () => undefined,
  probe,
  stopsWhileLoading: false,
  // A database copied while it is written to may not open again.
  savesOnClose: true,
  worldFile: /^[^\\/]+\.sqlitedb$/,
  askToStop: async (_pid, _type, entry, state) => {
    await query(entry, "serverprocessstop");
    if (state) state.quitting = true;
  },
};
