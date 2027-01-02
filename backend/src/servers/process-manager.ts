import { execFile } from "node:child_process";
import { promises as fs, readFileSync } from "node:fs";
import os from "node:os";
import { promisify } from "node:util";
import {
  startDirect,
  sendCommandDirect,
  killDirect,
  killAllDirect,
  isRunningDirect,
  runningIdsDirect,
  pidsDirect,
} from "./process-direct";
import { processTable, type ProcessRow } from "./host-info";
import { gameState, hostedGame, probeGame, watchGame } from "../games/index";
import type { HostedGame } from "../games/game";
import type { ReportProgress } from "./install-progress";
import type { ResourceUsage, ServerEntry } from "../types";
import { readTypedAsUtf8 } from "./java-runtime";

const execFileAsync = promisify(execFile);

/**
 * Path of the plain, line-based console log for a server, written by piping
 * the server's stdout through `tee` (see startServer). The console viewer
 * tails this file rather than attaching to screen directly (see
 * console-stream.ts).
 */
export function consoleLogPath(entry: ServerEntry): string {
  return `${entry.folder}/dashboard-console.log`;
}

// Matches the "<pid>.<name>" prefix of each session line in `screen -ls`
// output. Deliberately ignores everything after the name (state, and on
// some screen versions an extra "(date time)" field before the state) since
// only the name is needed to check whether a given session exists.
const SCREEN_LIST_RE = /^\s*(\d+)\.(\S+)/gm;

// `screen -ls` exits non-zero when there are zero sessions, but still
// prints (or omits) useful stdout on both success and that "failure" - this
// pulls the raw listing out of whichever path it came from.
async function rawScreenList(): Promise<string> {
  try {
    const { stdout } = await execFileAsync("screen", ["-ls"]);
    return stdout;
  } catch (err) {
    return (err as { stdout?: string }).stdout ?? "";
  }
}

export class ScreenNotInstalledError extends Error {
  constructor() {
    super("The 'screen' command is not installed on this machine (try: apt install screen)");
    this.name = "ScreenNotInstalledError";
  }
}

let screenAvailabilityChecked = false;

/**
 * Whether this machine can run servers under screen.
 *
 * Decided once and cached: the answer cannot change while the process is
 * running, and every start, stop and status check would otherwise spawn a
 * `screen -v`.
 */
let screenAvailable: boolean | null = null;

export async function hasScreen(): Promise<boolean> {
  if (screenAvailable === null) {
    screenAvailable = await execFileAsync("screen", ["-v"]).then(
      () => true,
      () => false
    );
  }
  return screenAvailable;
}

export async function assertScreenInstalled(): Promise<void> {
  if (screenAvailabilityChecked) return;
  try {
    await execFileAsync("screen", ["-v"]);
    screenAvailabilityChecked = true;
  } catch {
    throw new ScreenNotInstalledError();
  }
}

/**
 * Returns the set of screen session names currently known to `screen -ls`,
 * regardless of attached/detached state. Session names include the pid
 * prefix in raw `screen -ls` output (e.g. "12345.mc-survival-abc123"); this
 * returns just the name part after the dot.
 */
export async function listScreenSessionNames(): Promise<Set<string>> {
  // Callers use this to answer "which of these servers are up"; without screen
  // the answer comes from the child processes this dashboard is holding, keyed
  // by screen name so every caller keeps working unchanged.
  if (!(await hasScreen())) {
    const ids = runningIdsDirect();
    const { serverRegistry } = await import("./registry");
    return new Set(
      serverRegistry
        .list()
        .filter((e) => ids.has(e.id))
        .map((e) => e.screenName)
    );
  }
  const stdout = await rawScreenList();
  const names = new Set<string>();
  for (const match of stdout.matchAll(SCREEN_LIST_RE)) {
    names.add(match[2]);
  }
  return names;
}

/** Same as listScreenSessionNames, but keyed by name to the screen manager's own PID. */
export async function listScreenPids(): Promise<Map<string, number>> {
  if (!(await hasScreen())) {
    const byId = pidsDirect();
    const { serverRegistry } = await import("./registry");
    const out = new Map<string, number>();
    for (const entry of serverRegistry.list()) {
      const pid = byId.get(entry.id);
      if (pid !== undefined) out.set(entry.screenName, pid);
    }
    return out;
  }
  const stdout = await rawScreenList();
  const pids = new Map<string, number>();
  for (const match of stdout.matchAll(SCREEN_LIST_RE)) {
    pids.set(match[2], Number(match[1]));
  }
  return pids;
}

export async function isServerRunning(entry: ServerEntry): Promise<boolean> {
  if (!(await hasScreen())) return isRunningDirect(entry);
  const names = await listScreenSessionNames();
  return names.has(entry.screenName);
}

/**
 * Servers whose current down-ness (or imminent down-ness) was asked for by a
 * human or by the scheduler, rather than being a crash.
 *
 * Nothing else in this module records intent: a graceful `stopServer` can take
 * the full timeout, and for every second of that `isServerRunning` already
 * returns false. A crash monitor watching only that signal would therefore
 * "rescue" every deliberate stop and fight every scheduled restart, so it has
 * to consult this set instead.
 */
const intentionallyStopped = new Set<string>();

/** Set once the whole dashboard is closing, so nothing starts a server again. */
let shuttingDown = false;

export function markIntentionalStop(serverId: string): void {
  intentionallyStopped.add(serverId);
}

export function isIntentionallyStopped(serverId: string): boolean {
  return intentionallyStopped.has(serverId);
}

/**
 * Fires a webhook without letting it affect the operation that triggered it.
 *
 * Imported here rather than at the top of the file: the webhook module reaches
 * back into server state, and a static import would close a cycle at load
 * time. A failing notification must never turn a successful start into an
 * error, so everything is swallowed.
 */
async function notify(event: string, message: string): Promise<void> {
  try {
    const { emit } = await import("../webhooks/webhooks");
    await emit(event as Parameters<typeof emit>[0], message);
  } catch {
    // A notification nobody receives is not a reason to fail the action.
  }
}

/** Servers whose game is being brought up to date, which comes before they run. */
const preparing = new Set<string>();

/**
 * Fetches a game's server, or brings it up to date.
 *
 * Not while one is running: its files are in use and cannot be replaced. That
 * one was updated when it started.
 */
export async function prepareGame(game: HostedGame, report?: ReportProgress): Promise<void> {
  const { serverRegistry } = await import("./registry");
  const up = runningIdsDirect();
  const inUse = serverRegistry.list().some((other) => other.game === game.id && up.has(other.id));
  if (!inUse || !game.installed()) await game.update(report);
}

/** Some games keep one thing that two of their servers would both want. */
async function assertAlone(entry: ServerEntry, game: HostedGame): Promise<void> {
  if (!game.oneAtATime) return;
  const { serverRegistry } = await import("./registry");
  const up = runningIdsDirect();
  const other = serverRegistry
    .list()
    .find(({ id, game: its }) => id !== entry.id && up.has(id) && hostedGame(its)?.oneAtATime === game.oneAtATime);
  if (other) throw new Error(`Ebből egyszerre csak egy szerver futhat. Előbb állítsd le ezt: ${other.name}`);
}

async function startHosted(entry: ServerEntry, game: HostedGame, logFile: string): Promise<void> {
  if (preparing.has(entry.id)) return;
  preparing.add(entry.id);
  try {
    await assertAlone(entry, game);
    await prepareGame(game);
    // The settings may have been changed while that went on.
    const current = (await import("./registry")).serverRegistry.get(entry.id);
    if (!current) throw new Error("A szerver közben törölve lett.");
    await assertAlone(current, game);
    const launch = await game.launch(current);
    if (shuttingDown) throw new Error("A program éppen leáll.");
    startDirect(current, logFile, {
      ...launch,
      ...watchGame(game, current.id),
      ownLog: game.logFile && (() => game.logFile!(current)),
    });
    probeGame(game, current);
  } finally {
    preparing.delete(entry.id);
  }
}

/** One that phones can join too has to be told a few things first; see crossplay.ts. */
async function phoneOptions(entry: ServerEntry): Promise<Record<string, string> | undefined> {
  if (!entry.bedrock) return undefined;
  const options = await (await import("./crossplay")).prepareCrossplay(entry);
  if (shuttingDown) throw new Error("A program éppen leáll.");
  return options;
}

export async function startServer(entry: ServerEntry): Promise<void> {
  // Pressed again while the first one is still fetching something.
  if (preparing.has(entry.id)) return;
  if (shuttingDown) throw new Error("A program éppen leáll.");
  const game = hostedGame(entry.game);
  if (game && !game.supported()) {
    throw new Error(`${game.label}-szerver egyelőre csak Windowson indítható.`);
  }
  const useScreen = await hasScreen();
  if (useScreen) await assertScreenInstalled();
  // Something may be waiting on its port in its place, if it was asleep.
  await (await import("./sleep")).endSleep(entry.id, true);
  // Starting it is the clearest possible statement that it should be up.
  intentionallyStopped.delete(entry.id);
  if (await isServerRunning(entry)) {
    return;
  }
  let options: Record<string, string> | undefined;
  if (entry.bedrock) {
    preparing.add(entry.id);
    try {
      options = await phoneOptions(entry);
    } finally {
      preparing.delete(entry.id);
    }
  }
  // An answer from the previous run would make this one look ready at once.
  (await import("./rcon-poller")).forgetPlayers(entry.id);
  (await import("./chat")).forgetSaid(entry.id);
  if (!game && process.platform === "win32") await readTypedAsUtf8(entry.folder, entry.startScript);
  const logFile = consoleLogPath(entry);
  // Whatever is in the live log belongs to the previous run, so it is archived
  // before being cleared - otherwise restarting a crashed server destroys the
  // log that explains the crash. Imported lazily to avoid a cycle: the archive
  // needs consoleLogPath from this module.
  await (await import("./console-archive")).archiveCurrentLog(entry);
  // Start each run from an empty logfile so the live console never replays
  // stale lines from a previous run on the next attach.
  await fs.writeFile(logFile, "").catch(() => undefined);
  // Pipe stdout/stderr through `tee` instead of using `screen -L -Logfile`:
  // screen's own logfile writer only flushes its buffer to disk every 10
  // seconds (hardcoded default, confirmed not adjustable at runtime via
  // `-X logfile flush <secs>` on a session already logging), which made the
  // tailed web console lag by up to 10s. `tee` writes each chunk as it
  // arrives, so the logfile - and the tailed console - stays near-real-time.
  // Stdin is unaffected: it still goes straight to the script/JVM on the left
  // of the pipe, so `sendCommand`'s `screen -X stuff` keeps working the same.
  if (!useScreen) {
    // No screen means the dashboard owns the process itself - see
    // process-direct for what that costs and why it is right there.
    if (game) await startHosted(entry, game, logFile);
    else startDirect(entry, logFile, undefined, options);
    void notify("server.started", `${entry.name} elindult.`);
    return;
  }

  const command = `cd "${entry.folder}" && bash "${entry.startScript}" 2>&1 | tee "${logFile}"`;
  await execFileAsync(
    "screen",
    ["-dmS", entry.screenName, "bash", "-c", command],
    // Under systemd there's no controlling terminal, so TERM is typically
    // missing/"dumb" - give the session a real one from the start so screen
    // never has to guess at terminal capabilities later when a display
    // attaches (see console-stream.ts for the full explanation).
    { env: { ...process.env, TERM: "xterm-256color", ...options } }
  );
  void notify("server.started", `${entry.name} elindult.`);
}

/**
 * Sends a line of input into the running screen session, as if typed at
 * the console. Independent of whether a console-stream viewer is attached.
 */
export async function sendCommand(entry: ServerEntry, command: string): Promise<void> {
  const game = hostedGame(entry.game);
  if (game && !game.commands) throw new Error(`A ${game.label} szervere nem fogad parancsokat.`);
  if (!(await hasScreen())) {
    sendCommandDirect(entry, command);
    return;
  }
  await execFileAsync("screen", ["-S", entry.screenName, "-X", "stuff", `${command}\n`]);
}

/** The longest a server of another game gets to load, save and close. */
const HOSTED_STOP_MS = 120_000;
/** How long before that limit it is asked even if it never finished loading. */
const HOSTED_LAST_CHANCE_MS = 25_000;

/**
 * Asks a server of another game to save and close, and waits until it has.
 *
 * One that is still loading is left to finish first, unless the game copes with
 * being asked then.
 */
async function stopHosted(entry: ServerEntry, game: HostedGame, timeoutMs: number): Promise<void> {
  const stopped = () =>
    // Otherwise the log would look like that of a server that broke off.
    fs.appendFile(consoleLogPath(entry), "\n[dashboard] leállítva\n").catch(() => undefined);
  if (game.nothingToLose?.(entry)) {
    await killDirect(entry);
    await stopped();
    void notify("server.stopped", `${entry.name} leállt.`);
    return;
  }
  const start = Date.now();
  let lastAsked = 0;
  while (Date.now() - start < timeoutMs) {
    const state = gameState(entry.id);
    const pid = pidsDirect().get(entry.id);
    const lastChance = Date.now() - start > timeoutMs - HOSTED_LAST_CHANCE_MS;
    const willListen = game.stopsWhileLoading || state?.ready || lastChance;
    if (pid !== undefined && !state?.quitting && willListen && Date.now() - lastAsked > 10_000) {
      lastAsked = Date.now();
      await game
        .askToStop(pid, (command) => sendCommandDirect(entry, command), entry, state)
        .catch((err) => console.error(`[${game.id}] Could not ask "${entry.name}" to stop:`, err));
    }
    await new Promise((r) => setTimeout(r, 500));
    if (!isRunningDirect(entry)) {
      await stopped();
      void notify("server.stopped", `${entry.name} leállt.`);
      return;
    }
  }
  await killDirect(entry);
  void notify("server.stopped", `${entry.name} leállt (a türelmi idő letelte után kilőve).`);
}

/** How often an unanswered stop command is repeated. */
const STOP_REPEAT_MS = 5_000;

export async function stopServer(
  entry: ServerEntry,
  timeoutMs = entry.game === "minecraft" ? 60_000 : HOSTED_STOP_MS,
  /** Only until somebody wants in again; see sleep.ts. */
  toSleep = false
): Promise<void> {
  if (!toSleep) await (await import("./sleep")).endSleep(entry.id);
  const game = hostedGame(entry.game);
  const pid = pidsDirect().get(entry.id);
  // When the whole program closes there is nobody left to act on it.
  const reason = shuttingDown || pid === undefined ? null : await game?.cannotStop?.(pid);
  if (reason) throw new Error(reason);
  markIntentionalStop(entry.id);
  if (!(await isServerRunning(entry))) {
    return;
  }
  if (game) return stopHosted(entry, game, timeoutMs);
  await sendCommand(entry, entry.stopCommand);

  const start = Date.now();
  let lastSent = start;
  while (Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1000));
    if (!(await isServerRunning(entry))) {
      void notify("server.stopped", `${entry.name} leállt.`);
      return;
    }
    // A server that is still loading reads the command before it can carry it
    // out: Paper answers with an exception and carries on running. Saying it
    // once would then end in the kill below, with nothing saved.
    if (Date.now() - lastSent >= STOP_REPEAT_MS) {
      lastSent = Date.now();
      await sendCommand(entry, entry.stopCommand).catch(() => undefined);
    }
  }

  // Graceful stop timed out - kill the whole process tree rather than leaving
  // it to fight a restart loop.
  if (await hasScreen()) {
    await execFileAsync("screen", ["-S", entry.screenName, "-X", "quit"]).catch(() => undefined);
  } else {
    await killDirect(entry);
  }
  void notify("server.stopped", `${entry.name} leállt (a türelmi idő letelte után kilőve).`);
}

/** The servers that run as children of this process, by name. */
export async function ownedServerNames(): Promise<string[]> {
  const ids = runningIdsDirect();
  const { serverRegistry } = await import("./registry");
  return serverRegistry
    .list()
    .filter((entry) => ids.has(entry.id))
    .map((entry) => entry.name);
}

/**
 * Stops every server this process owns, and waits for them to save.
 *
 * Only for the arrangement where the servers are children of the dashboard:
 * under screen they are meant to outlive it, and stopping them because the
 * dashboard was restarted would throw everybody out for nothing.
 */
export async function stopOwnedServers(timeoutMs = 90_000): Promise<void> {
  shuttingDown = true;
  if (await hasScreen()) return;
  const ids = runningIdsDirect();
  const { serverRegistry } = await import("./registry");
  await Promise.allSettled(
    serverRegistry
      .list()
      .filter((entry) => ids.has(entry.id))
      .map((entry) => stopServer(entry, timeoutMs))
  );
  // Whatever is left has been removed from the list while it was running.
  await killAllDirect();
}

export async function restartServer(entry: ServerEntry): Promise<void> {
  await stopServer(entry);
  await startServer(entry);
}

/**
 * Immediately tears down the screen session (and whatever process tree it
 * holds) without sending the stop command or waiting - for a server that's
 * hung or unresponsive to normal `stop`, not a substitute for it in the
 * common case.
 */
export async function killServer(entry: ServerEntry): Promise<void> {
  await (await import("./sleep")).endSleep(entry.id);
  markIntentionalStop(entry.id);
  if (!(await isServerRunning(entry))) {
    return;
  }
  if (!(await hasScreen())) {
    await killDirect(entry);
    return;
  }
  await execFileAsync("screen", ["-S", entry.screenName, "-X", "quit"]).catch(() => undefined);
}

/**
 * Instantaneous CPU usage, as a percentage of one core.
 *
 * `ps pcpu` reports CPU averaged over the process's whole lifetime, which is
 * useless for a chart: a server that has been up for hours barely moves no
 * matter what it is doing right now. This instead reads the process's
 * cumulative CPU ticks out of /proc and divides the delta by the wall time
 * since the previous sample, which is what "CPU right now" actually means.
 *
 * The first sample for a process has no predecessor to diff against, so it
 * falls back to the lifetime average rather than reporting a misleading zero.
 */
const CLOCK_TICKS_PER_SEC = 100; // Linux USER_HZ; constant on every supported platform here.

interface CpuSample {
  ticks: number;
  atMs: number;
  percent: number;
}

const lastCpuSample = new Map<number, CpuSample>();

// getResourceUsageMap has several independent callers (the server list poll,
// the detail view, the history sampler). Each one recomputing the delta would
// mean they keep resetting each other's baseline, and a delta measured over a
// few milliseconds is mostly noise - which showed up as the value jumping
// between ~5% and ~380% between adjacent samples. Below this spacing, callers
// get the last computed figure instead of a fresh, meaningless one.
const MIN_CPU_SAMPLE_GAP_MS = 2_000;

function readCpuTicks(pid: number): number | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf-8");
    // The comm field can contain spaces and parentheses, so fields are counted
    // from after the final ')' rather than by splitting the whole line.
    const afterComm = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    // Fields 14/15 in proc(5) are utime/stime; they are indices 11/12 here.
    const utime = Number(afterComm[11]);
    const stime = Number(afterComm[12]);
    if (!Number.isFinite(utime) || !Number.isFinite(stime)) return null;
    return utime + stime;
  } catch {
    return null;
  }
}

/**
 * How long a process has been running, in seconds.
 *
 * Field 22 of /proc/<pid>/stat is the start time in clock ticks since boot, so
 * subtracting it from the machine's uptime gives the process's own. Taken from
 * the kernel rather than remembered when the dashboard started it: a server
 * that was already up when the dashboard restarted still has an uptime, and it
 * is not "since the dashboard noticed".
 */
function readUptimeSeconds(pid: number): number | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf-8");
    const afterComm = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    // Field 22 in proc(5) is starttime; index 19 counting from after the comm.
    const startTicks = Number(afterComm[19]);
    if (!Number.isFinite(startTicks)) return null;
    const bootUptime = Number(readFileSync("/proc/uptime", "utf-8").split(" ")[0]);
    if (!Number.isFinite(bootUptime)) return null;
    return Math.max(0, Math.round(bootUptime - startTicks / CLOCK_TICKS_PER_SEC));
  } catch {
    // No /proc: this machine is not Linux, and the direct-spawn path knows its
    // own start time instead.
    return null;
  }
}

/**
 * On Windows a hundred is the whole computer, the way its Task Manager has it:
 * a server that is starting is not at "419%". Elsewhere it is one core, as in top.
 */
const CPU_SHARES = process.platform === "win32" ? Math.max(1, os.cpus().length) : 1;

function instantaneousCpuPercent(row: ProcessRow): number {
  const pid = row.pid;
  const fallback = row.cpu;
  const ticks = row.cpuTicks ?? readCpuTicks(pid);
  const now = Date.now();
  if (ticks === null) return fallback;

  const previous = lastCpuSample.get(pid);
  if (!previous) {
    lastCpuSample.set(pid, { ticks, atMs: now, percent: fallback });
    return fallback;
  }

  const elapsedMs = now - previous.atMs;
  if (elapsedMs < MIN_CPU_SAMPLE_GAP_MS) return previous.percent;

  const cpuSec = (ticks - previous.ticks) / CLOCK_TICKS_PER_SEC;
  const rawPercent = (cpuSec / (elapsedMs / 1000)) * 100;
  const percent =
    Number.isFinite(rawPercent) && rawPercent >= 0 ? Math.round(rawPercent * 10) / 10 : previous.percent;
  lastCpuSample.set(pid, { ticks, atMs: now, percent });
  return percent;
}

/** Drops bookkeeping for processes that no longer exist, so the sample map
 * does not grow for the life of the dashboard. */
function pruneCpuSamples(livePids: Set<number>): void {
  for (const pid of lastCpuSample.keys()) {
    if (!livePids.has(pid)) lastCpuSample.delete(pid);
  }
}

/** What only starts the servers of some games. It can be bigger than a young server. */
const STARTERS = /^(?:powershell|cmd|conhost)(?:\.exe)?$/i;

/** Whichever of a process and the ones below it uses the most memory. */
function largestUnder(rootPid: number, rows: ProcessRow[]): ProcessRow | undefined {
  const under = new Set([rootPid]);
  let before = 0;
  while (under.size > before) {
    before = under.size;
    for (const row of rows) if (under.has(row.ppid)) under.add(row.pid);
  }
  return rows.filter((row) => under.has(row.pid) && !STARTERS.test(row.name)).sort((a, b) => b.rssKb - a.rssKb)[0];
}

/**
 * Resource usage (CPU%, RAM) for every currently running server, keyed by
 * server id. A single `ps` + `screen -ls` call is shared across all servers
 * rather than spawning one of each per server, since this is polled on
 * every dashboard list refresh.
 *
 * Each server's screen session wraps `bash -c "... | tee ..."`, so the
 * actual java process is a few generations below the screen manager's own
 * PID - this walks the process tree from there to find it.
 */
export async function getResourceUsageMap(entries: ServerEntry[]): Promise<Map<string, ResourceUsage>> {
  const result = new Map<string, ResourceUsage>();
  const livePids = new Set<number>();
  const screenPids = await listScreenPids();
  const relevant = entries.filter((e) => screenPids.has(e.screenName));
  if (relevant.length === 0) return result;

  // The list of servers must still arrive when the process list does not: a
  // missing CPU figure is a gap, a missing server list is a broken program.
  const rows = await processTable().catch(() => [] as ProcessRow[]);
  const byPpid = new Map<number, ProcessRow[]>();
  for (const row of rows) {
    const siblings = byPpid.get(row.ppid) ?? [];
    siblings.push(row);
    byPpid.set(row.ppid, siblings);
  }

  for (const entry of relevant) {
    const rootPid = screenPids.get(entry.screenName)!;
    const queue = [rootPid];
    const seen = new Set<number>();
    // Other games' servers are started directly, but what is started may only be
    // there to start the real one: that is the one with the memory.
    const own = entry.game === "minecraft" ? undefined : largestUnder(rootPid, rows);
    while (queue.length > 0) {
      const pid = queue.shift()!;
      if (seen.has(pid)) continue;
      seen.add(pid);
      const children = byPpid.get(pid) ?? [];
      const javaProc = own ?? children.find((c) => c.name.toLowerCase().includes("java"));
      if (javaProc) {
        livePids.add(javaProc.pid);
        result.set(entry.id, {
          cpuPercent: instantaneousCpuPercent(javaProc) / CPU_SHARES,
          memoryMb: Math.round(javaProc.rssKb / 1024),
          uptimeSeconds:
            javaProc.startedAtMs !== null
              ? Math.max(0, Math.round((Date.now() - javaProc.startedAtMs) / 1000))
              : readUptimeSeconds(javaProc.pid),
        });
        break;
      }
      for (const child of children) queue.push(child.pid);
    }
  }

  pruneCpuSamples(livePids);
  return result;
}
