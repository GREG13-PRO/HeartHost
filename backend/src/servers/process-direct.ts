import { spawn, execFile, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Launch } from "../games/game";
import type { Watcher } from "../games/index";
import type { ServerEntry } from "../types";

const execFileAsync = promisify(execFile);

/**
 * Runs a Minecraft server as a child process of the dashboard, without screen.
 *
 * The screen-based path is the right one on a Linux host, where the dashboard
 * is a service and the servers have to outlive it. This one exists for the
 * case where the dashboard *is* the app on the user's own machine - notably
 * Windows, which has no screen, no tail, and no /proc - and the app owning the
 * process it started is the natural arrangement there.
 *
 * The trade is stated rather than hidden: a server started this way does not
 * survive the dashboard being closed, because it is a child of it. On a
 * single-machine install that is what someone expects; it is why this is not
 * the default anywhere screen is available.
 */

interface Running {
  child: ChildProcess;
  startedAt: number;
  inputEncoding?: BufferEncoding;
}

const running = new Map<string, Running>();

export function isRunningDirect(entry: ServerEntry): boolean {
  const found = running.get(entry.id);
  if (!found) return false;
  if (found.child.exitCode !== null || found.child.signalCode !== null) {
    running.delete(entry.id);
    return false;
  }
  return true;
}

export function runningIdsDirect(): Set<string> {
  for (const [id, found] of running) {
    if (found.child.exitCode !== null || found.child.signalCode !== null) running.delete(id);
  }
  return new Set(running.keys());
}

export function pidsDirect(): Map<string, number> {
  const out = new Map<string, number>();
  for (const [id, found] of running) {
    if (found.child.pid !== undefined) out.set(id, found.child.pid);
  }
  return out;
}

/**
 * Chooses how to run the start script.
 *
 * A .bat cannot be executed directly by CreateProcess and a .sh needs a shell
 * that Windows does not have, so the extension decides - and an unknown one is
 * an error rather than a guess, because guessing wrong here means a server
 * that silently never starts.
 */
function launcher(startScript: string): { command: string; args: string[] } {
  const lower = startScript.toLowerCase();
  if (lower.endsWith(".bat") || lower.endsWith(".cmd")) {
    // By its name alone it is not found where Windows is told to be careful
    // (NoDefaultCurrentDirectoryInExePath).
    return { command: process.env.COMSPEC ?? "cmd.exe", args: ["/c", path.isAbsolute(startScript) ? startScript : `.\\${startScript}`] };
  }
  if (lower.endsWith(".sh")) {
    return { command: "bash", args: [startScript] };
  }
  if (lower.endsWith(".jar")) {
    return { command: "java", args: ["-jar", startScript, "nogui"] };
  }
  throw new Error(`Nem tudom, hogyan kell futtatni: ${startScript}`);
}

/** For a server that is a program of its own rather than a script in its folder. */
export type DirectLaunch = Launch & Watcher & { ownLog?: () => string | null };

/**
 * Follows a file that is being written, and hands over what is new in it.
 *
 * Gives back a last round, for what was written just before the end.
 */
export function followFile(file: () => string | null, onData: (chunk: Buffer) => void, everyMs = 500): () => void {
  let read = 0;
  const round = () => {
    const name = file();
    if (!name) return;
    let handle: number;
    try {
      handle = fs.openSync(name, "r");
    } catch {
      return;
    }
    try {
      const chunk = Buffer.alloc(256 * 1024);
      for (let got; (got = fs.readSync(handle, chunk, 0, chunk.length, read)) > 0; read += got) {
        onData(Buffer.from(chunk.subarray(0, got)));
      }
    } catch {
      // Read again in the next round, from where this one got to.
    } finally {
      fs.closeSync(handle);
    }
  };
  const timer = setInterval(round, everyMs);
  timer.unref();
  return () => {
    clearInterval(timer);
    round();
  };
}

export function startDirect(
  entry: ServerEntry,
  logFile: string,
  launch?: DirectLaunch,
  extraEnv?: Record<string, string>
): void {
  if (isRunningDirect(entry)) return;

  const { command, args } = launch ?? launcher(entry.startScript);
  // Appended rather than truncated: the caller has already archived and
  // cleared the previous run's log, and the console tail is reading this file
  // as it grows.
  const log = fs.createWriteStream(logFile, { flags: "a" });
  const child = spawn(command, args, {
    cwd: launch?.cwd ?? entry.folder,
    // stdin stays open: it is how commands reach the server, in place of
    // screen's `stuff`.
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env, TERM: "xterm-256color", ...launch?.env, ...extraEnv },
  });

  child.stderr?.pipe(log, { end: false });
  if (launch) {
    const keep = (chunk: Buffer) => {
      const kept = launch.output(chunk);
      if (!log.writableEnded) log.write(kept);
    };
    // One that writes a file says at most a few words here, and not in lines.
    const lastRound = launch.ownLog && followFile(launch.ownLog, keep);
    child.on("error", () => {
      lastRound?.();
      launch.ended();
    });
    if (lastRound) child.stdout?.pipe(log, { end: false });
    else child.stdout?.on("data", keep);
    // Once its output is through, which can be a moment after it has gone.
    child.on("close", () => {
      lastRound?.();
      const rest = launch.ended();
      if (!log.writableEnded) log.end(rest);
    });
  } else {
    child.stdout?.pipe(log, { end: false });
    child.on("exit", () => log.end());
  }
  child.on("exit", () => running.delete(entry.id));
  child.on("error", (err) => {
    log.write(`\n[dashboard] a folyamat nem indult el: ${err.message}\n`);
    log.end();
    running.delete(entry.id);
  });

  running.set(entry.id, { child, startedAt: Date.now(), inputEncoding: launch?.inputEncoding });
}

export function sendCommandDirect(entry: ServerEntry, command: string): void {
  const found = running.get(entry.id);
  if (!found?.child.stdin?.writable) {
    throw new Error("A szerver nem fut, vagy nem fogad parancsot.");
  }
  if (found.inputEncoding) found.child.stdin.write(`${command}\r\n`, found.inputEncoding);
  else found.child.stdin.write(`${command}\n`);
}

async function killById(id: string): Promise<void> {
  const found = running.get(id);
  if (!found?.child.pid) return;
  if (process.platform === "win32") {
    // The JVM is a grandchild of cmd.exe, so killing the immediate child would
    // leave the server running with nothing holding its handle.
    await execFileAsync("taskkill", ["/pid", String(found.child.pid), "/T", "/F"], { windowsHide: true }).catch(
      () => undefined
    );
  } else {
    try {
      found.child.kill("SIGKILL");
    } catch {
      // Already gone.
    }
  }
  running.delete(id);
}

export async function killDirect(entry: ServerEntry): Promise<void> {
  await killById(entry.id);
}

/** Everything started this way, for shutting down cleanly with the dashboard. */
export async function killAllDirect(): Promise<void> {
  for (const id of [...running.keys()]) {
    await killById(id).catch(() => undefined);
  }
}

export function directLogPath(entry: ServerEntry): string {
  return path.join(entry.folder, "dashboard-console.log");
}
