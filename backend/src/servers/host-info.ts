import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * What this machine can tell about itself, asked the way each system answers.
 *
 * The rest of the backend used to call `ps`, `ss`, `df` and `du` directly.
 * None of them exist on Windows, so there the CPU graph stayed empty and the
 * connection check reported a working server as broken.
 */

export interface DiskSpace {
  totalBytes: number;
  freeBytes: number;
}

export async function diskSpace(dir: string): Promise<DiskSpace | null> {
  try {
    const stats = await fsp.statfs(dir);
    return { totalBytes: stats.blocks * stats.bsize, freeBytes: stats.bavail * stats.bsize };
  } catch {
    return null;
  }
}

export async function directorySize(dir: string): Promise<number> {
  let total = 0;
  const queue = [dir];
  while (queue.length > 0) {
    const current = queue.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.isFile()) {
        total += (await fsp.stat(full).catch(() => null))?.size ?? 0;
      }
    }
  }
  return total;
}

// ------------------------------------------------------------------ sockets

export interface TcpSocket {
  localAddress: string;
  localPort: number;
  remoteAddress: string;
  state: "listening" | "established" | "other";
}

function splitAddress(value: string): { address: string; port: number } {
  const colon = value.lastIndexOf(":");
  return {
    address: value.slice(0, colon).replace(/^\[|\]$/g, ""),
    port: Number(value.slice(colon + 1)),
  };
}

/**
 * Parses `netstat -ano -p TCP`.
 *
 * The state column is translated on a localised Windows ("FIGYELŐ" and so on),
 * so a listener is recognised by its remote port being zero instead, which is
 * the same in every language.
 */
export function parseNetstat(output: string): TcpSocket[] {
  const sockets: TcpSocket[] = [];
  for (const line of output.split(/\r?\n/)) {
    const columns = line.trim().split(/\s+/);
    if (columns.length < 4 || !/^TCP/i.test(columns[0])) continue;
    const local = splitAddress(columns[1]);
    const remote = splitAddress(columns[2]);
    if (!Number.isInteger(local.port) || !Number.isInteger(remote.port)) continue;
    sockets.push({
      localAddress: local.address,
      localPort: local.port,
      remoteAddress: remote.address,
      state:
        remote.port === 0
          ? "listening"
          : /WAIT|SYN|CLOS|LAST/i.test(columns[3])
            ? "other"
            : "established",
    });
  }
  return sockets;
}

async function windowsSockets(): Promise<TcpSocket[]> {
  const run = (family: string) =>
    execFileAsync("netstat", ["-ano", "-p", family], { timeout: 6000, windowsHide: true }).then(
      ({ stdout }) => parseNetstat(stdout),
      () => []
    );
  return (await Promise.all([run("TCP"), run("TCPv6")])).flat();
}

/** Local addresses something is listening on for this port. */
export async function listeningAddresses(port: number): Promise<string[]> {
  if (process.platform === "win32") {
    const sockets = await windowsSockets();
    return sockets
      .filter((s) => s.state === "listening" && s.localPort === port)
      .map((s) => s.localAddress);
  }
  try {
    const { stdout } = await execFileAsync("ss", ["-ltn"], { timeout: 4000 });
    return stdout
      .split("\n")
      .slice(1)
      .map((line) => line.trim().split(/\s+/)[3] ?? "")
      .filter((local) => local.endsWith(`:${port}`))
      .map((local) => local.slice(0, local.lastIndexOf(":")));
  } catch {
    return [];
  }
}

/** Remote addresses connected to this port, one entry per socket. */
export async function connectedPeers(port: number): Promise<string[]> {
  if (process.platform === "win32") {
    const sockets = await windowsSockets();
    return sockets
      .filter((s) => s.state === "established" && s.localPort === port)
      .map((s) => s.remoteAddress);
  }
  try {
    const { stdout } = await execFileAsync(
      "ss",
      ["-Htn", "state", "established", `sport = :${port}`],
      { timeout: 5000 }
    );
    return stdout
      .split("\n")
      .map((line) => line.trim().split(/\s+/))
      .filter((columns) => columns.length >= 4)
      .map((columns) => splitAddress(columns[3]).address)
      .filter(Boolean);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- processes

export interface ProcessRow {
  pid: number;
  ppid: number;
  name: string;
  rssKb: number;
  /** Lifetime average where the system offers one, as a share of one core. */
  cpu: number;
  /** Hundredths of a second of CPU used so far; null when it has to be read elsewhere. */
  cpuTicks: number | null;
  startedAtMs: number | null;
}

/**
 * One PowerShell, kept open and asked again, rather than one per question.
 *
 * The dashboard asks every five seconds while a server runs, and starting
 * PowerShell costs more CPU than everything it is being asked to measure. It
 * closes itself once nobody has asked for a minute, and it ends with this
 * process because its input closes.
 */
const HELPER_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$epoch = [datetime]::new(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)
while ($null -ne [Console]::In.ReadLine()) {
  Get-CimInstance -Query 'SELECT ProcessId,ParentProcessId,Name,WorkingSetSize,KernelModeTime,UserModeTime,CreationDate FROM Win32_Process' | ForEach-Object {
    $start = 0
    if ($_.CreationDate) { $start = [long]($_.CreationDate.ToUniversalTime() - $epoch).TotalMilliseconds }
    [Console]::Out.WriteLine("$($_.ProcessId)|$($_.ParentProcessId)|$($_.WorkingSetSize)|$([long]$_.KernelModeTime + [long]$_.UserModeTime)|$start|$($_.Name)")
  }
  [Console]::Out.WriteLine('---')
  [Console]::Out.Flush()
}`;

const HELPER_IDLE_MS = 60_000;
const HELPER_TIMEOUT_MS = 15_000;

let helper: ChildProcessWithoutNullStreams | null = null;
let helperIdle: NodeJS.Timeout | null = null;
let pending: Promise<ProcessRow[]> | null = null;

export function stopProcessHelper(): void {
  if (helperIdle) clearTimeout(helperIdle);
  helperIdle = null;
  helper?.kill();
  helper = null;
}

export function parseHelperRows(text: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [pid, ppid, workingSet, cpu100ns, started, ...name] = line.split("|");
    if (name.length === 0 || !Number.isInteger(Number(pid))) continue;
    rows.push({
      pid: Number(pid),
      ppid: Number(ppid),
      name: name.join("|"),
      rssKb: Math.round(Number(workingSet) / 1024),
      cpu: 0,
      cpuTicks: Number(cpu100ns) / 100_000,
      startedAtMs: Number(started) || null,
    });
  }
  return rows;
}

function askHelper(): Promise<ProcessRow[]> {
  if (!helper) {
    const started = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", HELPER_SCRIPT],
      { windowsHide: true }
    );
    const forget = () => {
      if (helper === started) helper = null;
    };
    started.on("exit", forget);
    started.on("error", forget);
    started.stdin.on("error", forget);
    // Neither the helper nor its pipes may keep the dashboard alive.
    started.unref();
    helper = started;
  }
  const current = helper;
  if (helperIdle) clearTimeout(helperIdle);
  helperIdle = setTimeout(stopProcessHelper, HELPER_IDLE_MS);
  helperIdle.unref();

  return new Promise((resolve, reject) => {
    let text = "";
    const finish = (err?: Error) => {
      clearTimeout(timer);
      current.stdout.off("data", onData);
      current.off("exit", onExit);
      current.off("error", onExit);
      if (err) {
        stopProcessHelper();
        reject(err);
      } else {
        resolve(parseHelperRows(text));
      }
    };
    const onData = (chunk: Buffer) => {
      text += chunk.toString("utf-8");
      if (/^---\r?$/m.test(text)) finish();
    };
    const onExit = () => finish(new Error("A folyamatlista nem kérdezhető le."));
    const timer = setTimeout(onExit, HELPER_TIMEOUT_MS);
    current.stdout.on("data", onData);
    current.once("exit", onExit);
    current.once("error", onExit);
    current.stdin.write("list\n");
  });
}

export async function processTable(): Promise<ProcessRow[]> {
  if (process.platform === "win32") {
    // Several screens ask at once; they share one answer.
    pending ??= askHelper().finally(() => {
      pending = null;
    });
    return pending;
  }
  const { stdout } = await execFileAsync("ps", ["-axo", "pid=,ppid=,pcpu=,rss=,comm="], {
    maxBuffer: 8 * 1024 * 1024,
  });
  return stdout
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [pid, ppid, cpu, rssKb, ...name] = line.trim().split(/\s+/);
      return {
        pid: Number(pid),
        ppid: Number(ppid),
        name: name.join(" "),
        rssKb: Number(rssKb),
        cpu: Number(cpu),
        cpuTicks: null,
        startedAtMs: null,
      };
    });
}
