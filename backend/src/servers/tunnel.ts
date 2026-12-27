import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { env } from "../config/env";
import { hostedGame } from "../games/index";
import { downloadFile } from "./http-download";
import { serverPort } from "./connection-doctor";
import { serverRegistry } from "./registry";
import type { ServerEntry } from "../types";

/**
 * A public address for a server behind a home router.
 *
 * The biggest wall a beginner hits is not the server - it is that nobody
 * outside the house can reach it. The usual answer, "forward a port in your
 * router", needs an admin password, a model-specific interface and an address
 * the ISP may change weekly. A tunnel replaces all of that with an outbound
 * connection.
 *
 * It also runs a third-party binary on the operator's machine, which is exactly
 * how this project was compromised once. So it is built to refuse rather than
 * to trust:
 *
 *   - one pinned version, from the project's own GitHub releases and nowhere
 *     else, with the URL built here rather than taken from a response;
 *   - a sha256 pinned in this file for every binary and every architecture,
 *     checked after the download - and checked again *before* the download
 *     against the digest GitHub's API reports, so a release swapped under its
 *     own tag fails before a byte is fetched;
 *   - no root and no administrator: the agent's IPC endpoint is one of our own,
 *     not the system-wide one, which is the only reason this needs no
 *     privileges at all;
 *   - nothing is published until somebody says so - the route refuses without
 *     an explicit acceptance, and the claim is a link the operator opens.
 *
 * Updating the agent is deliberately a code change. "Fetch the newest release
 * and run it" is the shape of the attack this project has already survived.
 *
 * The agent only carries the traffic. Linking it to an account and asking for
 * an address are a handful of calls to playit's API, made from here: its
 * command line client prints the secret for a person to copy and waits forever
 * while doing it, which is no use to a program.
 */

interface Pin {
  version: string;
  asset: string;
  sha256: string;
}

/**
 * The daemon, pinned per platform.
 *
 * The hashes came from GitHub's release API, which publishes a digest per
 * asset, and were confirmed independently against the downloaded files. They
 * live here so the expected value never comes from the same request that
 * delivers the file. Windows is on 2.x because 1.x never shipped a daemon for
 * it.
 */
const PINNED: Record<string, Pin> = {
  "linux-x64": { version: "v1.0.10", asset: "playit-linux-amd64", sha256: "2df7d9f10227ab312b1ad341853db4e8a8243df5cfcdbae58713a4271711c339" },
  "linux-arm64": { version: "v1.0.10", asset: "playit-linux-aarch64", sha256: "4c0db3e7b3a8158e249441c2f0b73f54e83429395890c7b1ca45fd7a6303d763" },
  "linux-arm": { version: "v1.0.10", asset: "playit-linux-armv7", sha256: "92ec60988b1246e07ac090c663128bd04bdc0d7ff388db520e1ff7bb4e5003e0" },
  "linux-ia32": { version: "v1.0.10", asset: "playit-linux-i686", sha256: "d7215f3995e486bc231b3b542aa5f1ac6b0d604f8dae97bb14a9a64b49b3ed50" },
  "win32-x64": { version: "v2.1.1", asset: "playitd-windows-x86_64-signed.exe", sha256: "7b39d362b045b929e93c52a389172bfc0f323c4e0578255854391a9478d0b636" },
};

const pin = (): Pin | undefined => PINNED[`${process.platform}-${process.arch}`];

export class TunnelError extends Error {}

export interface TunnelState {
  running: boolean;
  /** A stored secret is what "claimed" means here. */
  claimed: boolean;
  /**
   * Where to go to link this agent to a playit.gg account.
   *
   * Until somebody opens this the agent does nothing, so it is the whole first
   * run and belongs on screen rather than in a log.
   */
  claimUrl: string | null;
  /** What a friend types in, once playit has handed one out. */
  address: string | null;
  /**
   * Why there is no address yet, when the reason is known: one of the codes
   * the interface can explain in the reader's language, or a plain sentence.
   */
  problem: string | null;
  agentVersion: string;
  /** The agent's last lines, so a failure is readable without opening a file. */
  log: string[];
}

const log: string[] = [];
const addresses = new Map<string, string>();
let problem: string | null = null;
let claim: { url: string; cancelled: boolean } | null = null;
let child: ChildProcessByStdio<null, Readable, Readable> | null = null;

function homeDir(): string {
  return path.join(env.dataDir, "tunnel");
}
const secretPath = () => path.join(homeDir(), "secret.toml");
/** Which servers asked to be public, so a restart picks up where it was. */
const enabledPath = () => path.join(homeDir(), "enabled.json");
const binaryPath = (version: string) =>
  path.join(homeDir(), `daemon-${version}${process.platform === "win32" ? ".exe" : ""}`);

/** Windows has named pipes where Linux has socket files. */
function socketPath(): string {
  if (process.platform !== "win32") return path.join(homeDir(), "playitd.sock");
  const id = crypto.createHash("sha256").update(env.dataDir).digest("hex").slice(0, 16);
  return `\\\\.\\pipe\\hearthost-playit-${id}`;
}

async function sha256Of(file: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  const stream = fs.createReadStream(file);
  for await (const chunk of stream) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * Fetches a pinned binary, or returns the one already fetched and still intact.
 *
 * A local copy that no longer matches is replaced rather than trusted: a
 * corrupted or swapped file on disk is exactly the thing that must not be run,
 * and re-downloading puts it back through the same check.
 */
async function ensureBinary(): Promise<string> {
  const pinned = pin();
  if (!pinned) throw new TunnelError("Ehhez a géphez nincs rögzített ügynök.");
  const { asset, sha256, version } = pinned;
  const dest = binaryPath(version);
  if (fs.existsSync(dest) && (await sha256Of(dest)) === sha256) return dest;

  // Asked before a byte is fetched: if the release has been replaced under its
  // own tag, nothing should be downloaded at all.
  try {
    const res = await fetch(
      `https://api.github.com/repos/playit-cloud/playit-agent/releases/tags/${version}`,
      { headers: { "User-Agent": "hearthost" } }
    );
    const release = (await res.json()) as { assets?: { name: string; digest?: string }[] };
    const published = release.assets?.find((a) => a.name === asset)?.digest?.replace("sha256:", "");
    if (published && published.toLowerCase() !== sha256) {
      throw new TunnelError(
        `A(z) ${asset} ellenőrzőösszege megváltozott a GitHubon azóta, hogy ez a verzió ide be lett építve. Semmi nem töltődött le.`
      );
    }
  } catch (err) {
    // An unreachable API is not a reason to refuse - the pinned hash below is
    // the check that matters, and this was only the second opinion.
    if (err instanceof TunnelError) throw err;
  }

  await fsp.mkdir(homeDir(), { recursive: true });
  await downloadFile(
    `https://github.com/playit-cloud/playit-agent/releases/download/${version}/${asset}`,
    dest
  );
  const actual = await sha256Of(dest);
  if (actual !== sha256) {
    await fsp.rm(dest, { force: true });
    throw new TunnelError(
      `A letöltött ${asset} ellenőrzőösszege nem egyezik a beépítettel. A fájl törölve, semmi nem indult el.`
    );
  }
  await fsp.chmod(dest, 0o755);
  return dest;
}

function note(line: string): void {
  const clean = line.replace(/\x1b\[[0-9;]*m/g, "").trimEnd();
  if (!clean) return;
  log.push(clean);
  if (log.length > 80) log.splice(0, log.length - 80);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- playit API

type ApiAnswer<T> =
  | { status: "success"; data: T }
  | { status: "fail"; data: string }
  | { status: "error"; data: { type: string; message: unknown } };

async function playit<T>(endpoint: string, body: unknown, secret?: string): Promise<ApiAnswer<T>> {
  const res = await fetch(`https://api.playit.gg${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "hearthost",
      ...(secret ? { Authorization: `Agent-Key ${secret}` } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return (await res.json()) as ApiAnswer<T>;
}

function readSecret(): string | null {
  try {
    const text = fs.readFileSync(secretPath(), "utf-8");
    return /secret_key\s*=\s*"([^"]+)"/.exec(text)?.[1] ?? (text.trim() || null);
  } catch {
    return null;
  }
}

async function writeSecret(secret: string): Promise<void> {
  if (!/^[0-9a-f]{16,256}$/i.test(secret)) throw new TunnelError("A playit.gg váratlan választ adott.");
  await fsp.mkdir(homeDir(), { recursive: true });
  await fsp.writeFile(secretPath(), `secret_key = "${secret}"\n`, { mode: 0o600 });
}

const CLAIM_TIMEOUT_MS = 15 * 60_000;

/**
 * Waits for the operator to approve this program on playit's site.
 *
 * The site only offers the approval while the program keeps saying it is
 * waiting, so this asks every two seconds rather than once at the end.
 */
async function waitForClaim(code: string, current: NonNullable<typeof claim>): Promise<string | null> {
  const deadline = Date.now() + CLAIM_TIMEOUT_MS;
  while (!current.cancelled && Date.now() < deadline) {
    try {
      const setup = await playit<string>("/claim/setup", {
        code,
        agent_type: "self-managed",
        version: `playit ${(pin()?.version ?? "").replace(/^v/, "")}`,
      });
      if (setup.status === "success" && setup.data === "UserRejected") {
        problem = "refused";
        return null;
      }
      if (setup.status === "success" && setup.data === "UserAccepted") {
        const answer = await playit<{ secret_key: string }>("/claim/exchange", { code });
        if (answer.status === "success") return answer.data.secret_key;
      }
    } catch {
      // The connection dropped for a moment; the next round asks again.
    }
    await sleep(2000);
  }
  if (!current.cancelled) problem = "expired";
  return null;
}

interface RunData {
  agent_id: string;
  tunnels: {
    display_address: string;
    tunnel_type: string | null;
    disabled_reason: string | null;
    agent_config?: { fields?: { name: string; value: string }[] };
  }[];
  pending: { status_msg: string }[];
}

/** What playit has to know about a server, or null when its game needs none. */
function wanted(entry: ServerEntry): { type: string; label: string; port: number } | null {
  if (entry.game === "minecraft") return { type: "minecraft-java", label: "Minecraft Java", port: serverPort(entry) };
  const game = hostedGame(entry.game);
  if (!game?.tunnelType || !entry.hosted?.port) return null;
  return { type: game.tunnelType, label: game.label, port: entry.hosted.port };
}

const CREATE_ERRORS: Record<string, string> = {
  RequiresVerifiedAccount: "email",
  RequiresPlayitPremium: "limit",
};

/**
 * Gets the address for one server, asking for a tunnel when it has none.
 *
 * Every server has its own port, so that is what tells its tunnel apart from
 * another server's on the same agent.
 */
async function resolveAddress(entry: ServerEntry): Promise<void> {
  const target = wanted(entry);
  if (!target) return;
  const { type, label, port } = target;
  let asked = false;
  for (let attempt = 0; attempt < 30 && child; attempt++) {
    const secret = readSecret();
    if (!secret) return;
    try {
      const answer = await playit<RunData>("/v1/agents/rundata", {}, secret);
      if (answer.status === "error" && answer.data.type === "auth") {
        problem = "forgotten";
        return;
      }
      if (answer.status === "success") {
        const mine = answer.data.tunnels.find((tunnel) => {
          const local = tunnel.agent_config?.fields?.find((field) => field.name === "local_port");
          return tunnel.tunnel_type === type && Number(local?.value ?? (type === "terraria" ? 7777 : 25565)) === port;
        });
        if (mine) {
          problem = mine.disabled_reason;
          addresses.set(entry.id, mine.display_address);
          note(`nyilvános cím: ${mine.display_address}`);
          return;
        }
        if (!asked && answer.data.pending.length === 0) {
          asked = true;
          const created = await playit<{ id: string }>(
            "/tunnels/create",
            {
              name: `${type.split("-")[0]}-${port}`,
              tunnel_type: type,
              port_type: "tcp",
              port_count: 1,
              origin: {
                type: "agent",
                data: { agent_id: answer.data.agent_id, local_ip: "127.0.0.1", local_port: port },
              },
              enabled: true,
              alloc: null,
              firewall_id: null,
              proxy_protocol: null,
            },
            secret
          );
          if (created.status !== "success") {
            const reason = created.status === "fail" ? created.data : JSON.stringify(created.data);
            note(`az alagút nem jött létre: ${reason}`);
            problem =
              CREATE_ERRORS[reason] ??
              `Nem sikerült címet kérni (${reason}). A playit.gg oldalán te is létrehozhatsz egy ${label} alagutat a ${port}-es portra.`;
            return;
          }
          note("alagút létrehozva, várakozás a címre");
        }
      }
    } catch (err) {
      note(`a playit.gg nem válaszolt: ${(err as Error).message}`);
    }
    await sleep(3000);
  }
  if (child && !addresses.has(entry.id)) problem = "late";
}

// ----------------------------------------------------------------- lifecycle

export function tunnelState(serverId?: string): TunnelState {
  return {
    running: child !== null || claim !== null,
    claimed: fs.existsSync(secretPath()),
    claimUrl: claim?.url ?? null,
    address: child && serverId ? (addresses.get(serverId) ?? null) : null,
    problem,
    agentVersion: pin()?.version ?? "",
    log: [...log],
  };
}

async function readEnabled(): Promise<string[]> {
  try {
    const ids = JSON.parse(await fsp.readFile(enabledPath(), "utf-8")) as unknown;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

async function runDaemon(): Promise<void> {
  if (child) return;
  const daemon = await ensureBinary();
  if (process.platform !== "win32") await fsp.rm(socketPath(), { force: true });
  const started = spawn(daemon, ["--secret-path", secretPath(), "--socket-path", socketPath()], {
    cwd: homeDir(),
    env: { ...process.env, HOME: homeDir() },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  }) as ChildProcessByStdio<null, Readable, Readable>;
  child = started;
  const onData = (chunk: Buffer) => chunk.toString("utf-8").split("\n").forEach(note);
  started.stdout.on("data", onData);
  started.stderr.on("data", onData);
  const gone = (reason: string) => {
    if (child !== started) return;
    child = null;
    note(reason);
    problem = "stopped";
  };
  started.on("exit", (code) => gone(`az ügynök kilépett (${code})`));
  started.on("error", (err) => gone(`az ügynök nem indult el: ${err.message}`));
}

async function connect(entry: ServerEntry): Promise<void> {
  try {
    await runDaemon();
    await resolveAddress(entry);
  } catch (err) {
    problem = (err as Error).message;
    note(problem);
  }
}

export async function startTunnel(entry: ServerEntry): Promise<TunnelState> {
  if (!wanted(entry)) throw new TunnelError("Ehhez a játékhoz nem kell nyilvános cím.");
  if (claim) throw new TunnelError("Már folyamatban van egy összekapcsolás.");
  problem = null;
  // Fetched and checked first, so a refusal comes back as this button's answer.
  await ensureBinary();
  const enabled = new Set([...(await readEnabled()), entry.id]);
  await fsp.writeFile(enabledPath(), JSON.stringify([...enabled]), "utf-8");

  if (readSecret()) {
    void connect(entry);
    // Long enough for an address that already exists to be in this answer.
    for (let i = 0; i < 12 && !addresses.has(entry.id) && !problem; i++) await sleep(250);
    return tunnelState(entry.id);
  }

  log.length = 0;
  const code = crypto.randomBytes(5).toString("hex");
  const current = { url: `https://playit.gg/claim/${code}`, cancelled: false };
  claim = current;
  void waitForClaim(code, current).then(async (secret) => {
    if (claim === current) claim = null;
    if (!secret || current.cancelled) return;
    try {
      await writeSecret(secret);
      note("összekapcsolva");
      await connect(entry);
    } catch (err) {
      problem = (err as Error).message;
    }
  });
  return tunnelState(entry.id);
}

async function stopDaemon(): Promise<void> {
  if (claim) claim.cancelled = true;
  claim = null;
  addresses.clear();
  const running = child;
  child = null;
  if (running) {
    running.kill("SIGTERM");
    const deadline = Date.now() + 3000;
    while (running.exitCode === null && running.signalCode === null && Date.now() < deadline) await sleep(100);
    if (running.exitCode === null && running.signalCode === null) running.kill("SIGKILL");
    note("leállítva");
  }
  if (process.platform !== "win32") await fsp.rm(socketPath(), { force: true });
}

export async function stopTunnel(): Promise<TunnelState> {
  await fsp.rm(enabledPath(), { force: true });
  await stopDaemon();
  problem = null;
  return tunnelState();
}

/** Stops the agent with the dashboard, and remembers that it was running. */
export const stopTunnelOnShutdown = stopDaemon;

/**
 * Brings back the tunnels that were on when the dashboard last closed.
 *
 * Only ever ones somebody switched on and did not switch off: the address a
 * friend saved has to keep working after the computer was restarted.
 */
export async function resumeTunnels(): Promise<void> {
  if (!readSecret()) return;
  for (const id of await readEnabled()) {
    const entry = serverRegistry.get(id);
    if (entry) await connect(entry);
  }
}

/**
 * Forgets the secret, so the agent can be claimed again.
 *
 * The counterpart to claiming: without it, handing this machine on would hand
 * on a live link to the previous owner's playit account.
 */
export async function resetTunnel(): Promise<TunnelState> {
  await stopTunnel();
  await fsp.rm(secretPath(), { force: true });
  note("a mentett titok törölve");
  return tunnelState();
}

export function hostArchSupported(): boolean {
  return pin() !== undefined;
}
