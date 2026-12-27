import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { extractZip } from "../files/zip";
import { downloadFile } from "../servers/http-download";
import type { ReportProgress } from "../servers/install-progress";
import { GameError } from "./game";
import { gamesDir, withStaging } from "./game-files";

const execFileAsync = promisify(execFile);

/**
 * Dedicated servers that come from Steam.
 *
 * Fetched with Valve's SteamCMD, which needs no account for these, and shared
 * by every server of the game here: they are large and identical.
 */

const STEAMCMD_URL = "https://steamcdn-a.akamaihd.net/client/installer/steamcmd.zip";
/** SteamCMD that says nothing for this long is not going to. */
const STALLED_MS = 180_000;

const steamDir = () => path.join(gamesDir(), "steamcmd");
const steamExe = () => path.join(steamDir(), "steamcmd.exe");

/** Whether SteamCMD considers the files complete: bit 4 is "fully installed". */
export function manifestComplete(manifest: string): boolean {
  const flags = /"StateFlags"\s+"(\d+)"/.exec(manifest);
  return flags !== null && (Number(flags[1]) & 4) !== 0;
}

/** How much a download will write in all, out of Steam's own note about it. */
export function bytesToWrite(manifest: string): number | null {
  return Number(/"BytesToStage"\s+"(\d+)"/.exec(manifest)?.[1]) || null;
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
    throw new GameError("A letöltött SteamCMD aláírása nem a Valve-é. A fájl törölve.");
  }
}

async function ensureSteamCmd(): Promise<void> {
  if (fs.existsSync(steamExe())) return;
  await withStaging(async (staging) => {
    const archive = path.join(staging, "steamcmd.zip");
    await downloadFile(STEAMCMD_URL, archive);
    const unpacked = path.join(staging, "steamcmd");
    await extractZip(archive, unpacked);
    await assertSignedByValve(path.join(unpacked, "steamcmd.exe"));
    await fsp.rm(steamDir(), { recursive: true, force: true });
    await fsp.rename(unpacked, steamDir());
  });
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

/**
 * One SteamCMD at a time: they share a folder, and a second one started beside
 * the first ends at once without having done anything.
 */
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

export interface SteamApp {
  dir: () => string;
  installed: () => boolean;
  update: (report?: ReportProgress) => Promise<void>;
}

/** One dedicated server on Steam: `folder` is its name beside the others. */
export function steamApp(appId: string, folder: string, exe: string, label: string): SteamApp {
  const dir = () => path.join(gamesDir(), folder);

  function readManifest(): string {
    try {
      return fs.readFileSync(path.join(dir(), "steamapps", `appmanifest_${appId}.acf`), "utf-8");
    } catch {
      return "";
    }
  }
  const installed = () => manifestComplete(readManifest()) && fs.existsSync(path.join(dir(), exe));

  function run(report?: ReportProgress): Promise<boolean> {
    return new Promise((resolve) => {
      // The folder is counted from where steamcmd.exe is.
      const child = spawn(
        steamExe(),
        ["+force_install_dir", `..\\${folder}`, "+login", "anonymous", "+app_update", appId, "+quit"],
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
        resolve(output.includes(`Success! App '${appId}'`));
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
  function update(report?: ReportProgress): Promise<void> {
    updating ??= oneAtATime(async () => {
      report?.("server");
      try {
        await ensureSteamCmd();
        // The first run only updates SteamCMD itself and then ends.
        for (let attempt = 0; attempt < 3; attempt++) {
          if (await run(report)) return;
        }
        throw new GameError(`A ${label} szerverét nem sikerült letölteni. Ellenőrizd az internetet, és próbáld újra.`);
      } catch (err) {
        if (!installed()) throw err;
        console.error(`[${folder}] Update failed, starting with what is installed:`, err);
      }
    }).finally(() => {
      updating = null;
    });
    return updating;
  }

  return { dir, installed, update };
}
