import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { env } from "../config/env";
import type { TunnelKind } from "../games/game";
import { hostedGame } from "../games/index";
import { downloadFile } from "./http-download";
import { serverPort } from "./connection-doctor";
import { isServerRunning } from "./process-manager";
import { serverRegistry } from "./registry";
import { isAsleep } from "./sleep";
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
 *     an explicit acceptance, and the claim is a link the operator opens;
 *   - it only runs while one of the servers it is for does. With all of them
 *     stopped there is nothing to reach, so there is no way in either.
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
  /** The same for those on a phone, where a server has a way in of its own for them. */
  phoneAddress: string | null;
  /** Switched on, and off only for as long as the server is. */
  paused: boolean;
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
/** The servers with a tunnel that were up in the last round. */
const up = new Set<string>();
/** Addresses somebody is waiting for right now, which a stopped server can have too. */
let asked = 0;
let lastNeeded = 0;
/** The whole program is closing, so nothing brings the agent back. */
let closing = false;

function homeDir(): string {
  return path.join(env.dataDir, "tunnel");
}
const secretPath = () => path.join(homeDir(), "secret.toml");
/** Which servers asked to be public, so a restart picks up where it was. */
const enabledPath = () => path.join(homeDir(), "enabled.json");
/** The tunnels switched off at playit.gg, which are still there to be switched on again. */
const offPath = () => path.join(homeDir(), "off.json");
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

export interface Tunnel {
  id?: string;
  name?: string;
  display_address: string;
  tunnel_type: string | null;
  port_type?: string;
  disabled_reason: string | null;
  agent_config?: { fields?: { name: string; value: string }[] };
}

interface RunData {
  agent_id: string;
  tunnels: Tunnel[];
  pending: { status_msg: string }[];
}

/** What playit has to know about a server, or null when its game needs none. */
export interface TunnelTarget extends TunnelKind {
  /** What the tunnel is called on playit's site. */
  name: string;
  label: string;
  port: number;
  /** Tells its players this address itself, so it has to be told it first. */
  announces?: boolean;
}

export function wanted(entry: ServerEntry): TunnelTarget | null {
  if (entry.game === "minecraft") {
    const port = serverPort(entry);
    return { type: "minecraft-java", protocol: "tcp", name: `minecraft-${port}`, label: "Minecraft Java", port };
  }
  const game = hostedGame(entry.game);
  if (!game?.tunnel || !entry.hosted?.port) return null;
  const { port } = entry.hosted;
  // One that takes over the port it is given cannot be told by its port.
  const name = `${game.id}-${game.tunnel.adopt ? entry.id.slice(0, 8) : port}`;
  return { ...game.tunnel, name, label: game.label, port, announces: game.announces };
}

/** The other way in, on a Java server that phones can join. */
export function wantedForPhones(entry: ServerEntry): TunnelTarget | null {
  if (!entry.bedrock) return null;
  const { port } = entry.bedrock;
  const kind = { type: "nethernet-with-signaling", protocol: "both", announces: true } as const;
  return { ...kind, name: `minecraft-bedrock-${port}`, label: "Minecraft Bedrock", port };
}

const phoneKey = (serverId: string) => `${serverId}:phones`;

/** The ports playit.gg assumes when it does not say one. */
const USUAL_PORT: Record<string, number> = { "minecraft-java": 25565, terraria: 7777, "nethernet-with-signaling": 19132 };

/** A server's own tunnel among those of this agent. */
export function findTunnel(tunnels: Tunnel[], target: TunnelTarget): Tunnel | undefined {
  const { type, protocol, port, name, adopt } = target;
  if (adopt) {
    const at = (tunnel: Tunnel) => Number(tunnel.display_address.split(":")[1]);
    return (
      tunnels.find((tunnel) => tunnel.name === name) ??
      // Renamed on playit's site: the server already uses its port.
      tunnels.find((tunnel) => tunnel.port_type === "udp" && at(tunnel) === port)
    );
  }
  return tunnels.find((tunnel) => {
    const local = tunnel.agent_config?.fields?.find((field) => field.name === "local_port")?.value;
    if (Number(local ?? USUAL_PORT[type ?? ""]) !== port) return false;
    // One made by hand on playit's site may be of another type, and just as good.
    if (protocol === "udp") return tunnel.port_type === "udp" || tunnel.port_type === "both";
    if (protocol === "both") return (type !== null && tunnel.tunnel_type === type) || tunnel.port_type === "both";
    return type === null ? tunnel.port_type !== "udp" : tunnel.tunnel_type === type;
  });
}

/**
 * The two ways playit.gg has of asking for a tunnel, the likelier one first.
 *
 * The older one is known to work for the TCP games. The newer one is what its
 * own site uses, and has been seen to work for the UDP ones.
 */
export function tunnelRequests(target: TunnelTarget, agentId: string): [endpoint: string, body: unknown][] {
  const { type, protocol, label, port, name, adopt, count = 1 } = target;
  const older: [string, unknown] = [
    "/tunnels/create",
    {
      name,
      tunnel_type: type,
      port_type: protocol,
      port_count: count,
      // Without a local port, playit's program uses the public one here too.
      origin: { type: "agent", data: { agent_id: agentId, local_ip: "127.0.0.1", local_port: adopt ? null : port } },
      enabled: true,
      alloc: null,
      firewall_id: null,
      proxy_protocol: null,
    },
  ];
  const newer: [string, unknown] = [
    "/v1/tunnels/create",
    {
      name,
      protocol: type
        ? { type: "tunnel-type", details: type }
        : {
            type: "raw-ports",
            details: { port_type: protocol, port_count: count, software_description: `${label} server` },
          },
      origin: {
        type: "agent",
        data: {
          agent_id: agentId,
          config: {
            fields: [
              { name: "local_ip", value: "127.0.0.1" },
              ...(adopt ? [] : [{ name: "local_port", value: String(port) }]),
            ],
          },
        },
      },
      endpoint: { type: "region", details: { region: "global", port: null } },
      enabled: true,
    },
  ];
  return protocol === "tcp" ? [older, newer] : [newer, older];
}

/** Null once playit.gg has taken the request, or else why it did not. */
export async function requestTunnel(target: TunnelTarget, agentId: string, secret: string): Promise<string | null> {
  let reason = "";
  for (const [endpoint, body] of tunnelRequests(target, agentId)) {
    const answer = await playit<{ id: string }>(endpoint, body, secret);
    if (answer.status === "success") return null;
    // A refusal is an answer. Only a request it did not understand is put differently.
    if (answer.status === "fail") return typeof answer.data === "string" ? answer.data : JSON.stringify(answer.data);
    reason ||= JSON.stringify(answer.data);
  }
  return reason;
}

/** The address the way the game takes it. */
export async function publicAddress(
  shown: string,
  { byIp, joinOffset = 0 }: TunnelKind,
  resolve = async (host: string) => (await dns.lookup(host, { family: 4 })).address
): Promise<string> {
  if (!byIp) return shown;
  const [host, port] = shown.split(":");
  if (!port) return shown;
  const numbers = await resolve(host).catch(() => host);
  return `${numbers}:${Number(port) + joinOffset}`;
}

/** Phones ask for the port apart from the address, so there has to be one. */
const withPort = (shown: string) => (shown.includes(":") ? shown : `${shown}:19132`);

const CREATE_ERRORS: Record<string, string> = {
  RequiresVerifiedAccount: "email",
  RequiresPlayitPremium: "limit",
  "requires-premium": "limit",
  "over-port-limit": "limit",
};

/**
 * Gets the address for one server, asking for a tunnel when it has none.
 *
 * Every server has its own port, so that is what tells its tunnel apart from
 * another server's on the same agent.
 */
async function resolveAddress(entry: ServerEntry): Promise<void> {
  await closeUnwanted();
  const main = wanted(entry);
  if (main) await resolveTarget(entry, main, entry.id);
  const phones = wantedForPhones(entry);
  // What went wrong with the first is not forgotten because this one worked.
  const before = problem;
  if (phones) await resolveTarget(entry, phones, phoneKey(entry.id));
  problem ??= before;
}

async function resolveTarget(entry: ServerEntry, target: TunnelTarget, key: string): Promise<void> {
  const { label, port, protocol } = target;
  let asked = false;
  const reopened = await reopen(key);
  for (let attempt = 0; attempt < 30 && child && readEnabled().includes(entry.id); attempt++) {
    const secret = readSecret();
    if (!secret) return;
    try {
      const answer = await playit<RunData>("/v1/agents/rundata", {}, secret);
      if (answer.status === "error" && answer.data.type === "auth") {
        problem = "forgotten";
        return;
      }
      if (answer.status === "success") {
        const mine = findTunnel(answer.data.tunnels, target);
        // Switched on again a moment ago, which may take one to show.
        const settling = reopened && attempt < 5 && Boolean(mine?.disabled_reason);
        if (mine && !settling) {
          problem = mine.disabled_reason && (CREATE_ERRORS[mine.disabled_reason] ?? mine.disabled_reason);
          const address = await publicAddress(target.announces ? withPort(mine.display_address) : mine.display_address, target);
          const given = Number(mine.display_address.split(":")[1]);
          if (target.adopt && given && given !== port && entry.hosted) {
            // Takes effect the next time the server starts.
            serverRegistry.updateHosted(entry.id, entry.name, target.adopt(entry.hosted, given));
          }
          if (target.announces) {
            serverRegistry.setPublicAddress(entry.id, await publicAddress(withPort(mine.display_address), { ...target, byIp: true }));
          }
          addresses.set(key, address);
          note(`nyilvános cím: ${address}`);
          return;
        }
        if (!mine && !asked && answer.data.pending.length === 0) {
          asked = true;
          const reason = await requestTunnel(target, answer.data.agent_id, secret);
          if (reason !== null) {
            note(`az alagút nem jött létre: ${reason}`);
            problem =
              CREATE_ERRORS[reason] ??
              `Nem sikerült címet kérni (${reason}). A playit.gg oldalán te is létrehozhatsz egy ${label} alagutat a ${port}-es ${protocol === "both" ? "TCP+UDP" : protocol.toUpperCase()}-portra.`;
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
  if (child && readEnabled().includes(entry.id) && !addresses.has(key)) problem = "late";
}

// --------------------------------------------------------------- one by one

function readOff(): Record<string, string> {
  try {
    return JSON.parse(fs.readFileSync(offPath(), "utf-8")) as Record<string, string>;
  } catch {
    return {};
  }
}

const writeOff = (off: Record<string, string>) => fsp.writeFile(offPath(), JSON.stringify(off), "utf-8");

/** The tunnels of servers nobody wants reachable, by the key of each. */
export function unwantedTunnels(tunnels: Tunnel[], entries: ServerEntry[], enabled: string[]): Record<string, string> {
  const ofServer = (entry: ServerEntry) =>
    ([[entry.id, wanted(entry)], [phoneKey(entry.id), wantedForPhones(entry)]] as const).flatMap(([key, target]) => {
      const id = target && findTunnel(tunnels, target)?.id;
      return id ? [[key, id] as const] : [];
    });
  // Two servers may take turns on one port, and so share a tunnel.
  const kept = new Set(entries.filter((entry) => enabled.includes(entry.id)).flatMap(ofServer).map(([, id]) => id));
  const others = entries.filter((entry) => !enabled.includes(entry.id)).flatMap(ofServer);
  return Object.fromEntries(others.filter(([, id]) => !kept.has(id)));
}

/**
 * Switches off, at playit.gg, the tunnels of servers that are not to be public.
 *
 * One agent carries every tunnel of this computer, so while it runs for one
 * server it would let people in to the others as well. Says whether all of them
 * are certain to be closed.
 */
async function closeUnwanted(): Promise<boolean> {
  const secret = readSecret();
  if (!secret) return true;
  try {
    const answer = await playit<RunData>("/v1/agents/rundata", {}, secret);
    if (answer.status !== "success") return false;
    const off = readOff();
    const unwanted = unwantedTunnels(answer.data.tunnels, serverRegistry.list(), readEnabled());
    for (const [key, id] of Object.entries(unwanted)) {
      if (off[key] === id) continue;
      const done = await playit("/tunnels/enable", { tunnel_id: id, enabled: false }, secret);
      if (done.status !== "success") return false;
      off[key] = id;
      await writeOff(off);
    }
    return true;
  } catch {
    return false;
  }
}

/** Switches a server's tunnel on again, if it was switched off from here. */
async function reopen(key: string): Promise<boolean> {
  const off = readOff();
  const id = off[key];
  const secret = readSecret();
  if (!id || !secret) return false;
  try {
    const done = await playit("/tunnels/enable", { tunnel_id: id, enabled: true }, secret);
    // A refusal means it is no longer there, and another one is asked for.
    if (done.status === "error") return false;
  } catch {
    return false;
  }
  const now = readOff();
  delete now[key];
  await writeOff(now);
  return true;
}

// ----------------------------------------------------------------- lifecycle

export function tunnelState(serverId?: string): TunnelState {
  const claimed = fs.existsSync(secretPath());
  // One agent serves them all, so that it runs says nothing about this server.
  const mine = serverId === undefined || readEnabled().includes(serverId);
  const paused = serverId !== undefined && mine && claimed && !claim && asked === 0 && !up.has(serverId);
  const known = (key: string) => (child || paused ? (addresses.get(key) ?? null) : null);
  return {
    running: claim !== null || (mine && child !== null),
    claimed,
    claimUrl: claim?.url ?? null,
    address: serverId ? known(serverId) : null,
    phoneAddress: serverId ? known(phoneKey(serverId)) : null,
    paused,
    problem: mine ? problem : null,
    agentVersion: pin()?.version ?? "",
    log: [...log],
  };
}

function readEnabled(): string[] {
  try {
    const ids = JSON.parse(fs.readFileSync(enabledPath(), "utf-8")) as unknown;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

async function runDaemon(): Promise<void> {
  if (child) return;
  const daemon = await ensureBinary();
  if (process.platform !== "win32") await fsp.rm(socketPath(), { force: true });
  // Another server's may have been quicker while this one was being checked.
  if (child || closing) return;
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

/** The same for somebody who just asked for it, whether or not the server is up. */
async function connectNow(entry: ServerEntry): Promise<void> {
  asked++;
  try {
    await connect(entry);
  } finally {
    asked--;
  }
}

export async function startTunnel(entry: ServerEntry): Promise<TunnelState> {
  if (!wanted(entry)) throw new TunnelError("Ehhez a játékhoz nem kell nyilvános cím.");
  if (claim) throw new TunnelError("Már folyamatban van egy összekapcsolás.");
  problem = null;
  // Fetched and checked first, so a refusal comes back as this button's answer.
  await ensureBinary();
  // Connected from here, so the next round need not.
  up.add(entry.id);
  const enabled = new Set([...readEnabled(), entry.id]);
  await fsp.writeFile(enabledPath(), JSON.stringify([...enabled]), "utf-8");

  if (readSecret()) {
    void connectNow(entry);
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
      await connectNow(entry);
    } catch (err) {
      problem = (err as Error).message;
    }
  });
  return tunnelState(entry.id);
}

/** Stops the agent alone. Which servers it is for, and where they are, is kept. */
async function stopDaemon(): Promise<void> {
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

/**
 * Takes one server off the internet, and leaves the others as they are.
 *
 * If playit.gg will not switch off just this one, all of them are: whoever
 * presses this has to be able to rely on it.
 */
export async function stopTunnel(serverId: string): Promise<TunnelState> {
  const others = readEnabled().filter((id) => id !== serverId && serverRegistry.get(id));
  if (others.length === 0) {
    await stopAllTunnels();
    return tunnelState(serverId);
  }
  await fsp.writeFile(enabledPath(), JSON.stringify(others), "utf-8");
  serverRegistry.setPublicAddress(serverId, undefined);
  up.delete(serverId);
  addresses.delete(serverId);
  addresses.delete(phoneKey(serverId));
  if (!(await closeUnwanted())) {
    await stopAllTunnels();
    throw new TunnelError("Ezt az egy címet nem sikerült külön kikapcsolni, ezért a biztonság kedvéért minden szerver nyilvános címe kikapcsolt.");
  }
  problem = null;
  return tunnelState(serverId);
}

export async function stopAllTunnels(): Promise<TunnelState> {
  // Told a way in that is gone, the servers would send people nowhere.
  for (const id of readEnabled()) serverRegistry.setPublicAddress(id, undefined);
  await fsp.rm(enabledPath(), { force: true });
  if (claim) claim.cancelled = true;
  claim = null;
  addresses.clear();
  up.clear();
  await stopDaemon();
  problem = null;
  return tunnelState();
}

/** Stops the agent with the dashboard, and remembers that it was running. */
export async function stopTunnelOnShutdown(): Promise<void> {
  closing = true;
  if (claim) claim.cancelled = true;
  await stopDaemon();
}

const ROUND_MS = 3_000;
/** A restart is over sooner than this, and need not throw the agent out. */
const LINGER_MS = 6_000;

/** One that is asleep counts: friends wake it through its public address. */
const isUp = async (entry: ServerEntry) => isAsleep(entry.id) || (await isServerRunning(entry));

const real = { isUp, connect, running: () => child !== null, stop: stopDaemon };

/**
 * Has the agent run exactly while a server it is for does.
 *
 * Looked at from here rather than told by whoever stops a server: they also
 * stop by crashing, by a command typed into the game and by a schedule, and
 * the way in has to close after every one of those. Only ever opens for
 * servers somebody switched it on for, and did not switch off.
 */
export async function tunnelRound(now = Date.now(), { isUp, connect, running, stop } = real): Promise<void> {
  if (closing || !readSecret()) return;
  const started: ServerEntry[] = [];
  let needed = asked > 0;
  for (const id of readEnabled()) {
    const entry = serverRegistry.get(id);
    if (!entry || !(await isUp(entry))) {
      up.delete(id);
      continue;
    }
    needed = true;
    if (up.has(id)) continue;
    up.add(id);
    started.push(entry);
  }
  if (needed) lastNeeded = now;
  if (started.length > 0) {
    if (asked === 0) problem = null;
    void (async () => {
      for (const entry of started) await connect(entry);
    })();
  }
  if (needed || !running() || now - lastNeeded < LINGER_MS) return;
  await stop();
  problem = null;
}

export function startTunnelWatch(): void {
  let busy = false;
  const round = () => {
    if (busy) return;
    busy = true;
    void tunnelRound()
      .catch((err) => console.error("[tunnel]", err))
      .finally(() => (busy = false));
  };
  round();
  setInterval(round, ROUND_MS).unref();
}

/**
 * Forgets the secret, so the agent can be claimed again.
 *
 * The counterpart to claiming: without it, handing this machine on would hand
 * on a live link to the previous owner's playit account.
 */
export async function resetTunnel(): Promise<TunnelState> {
  await stopAllTunnels();
  await fsp.rm(secretPath(), { force: true });
  await fsp.rm(offPath(), { force: true });
  note("a mentett titok törölve");
  return tunnelState();
}

export function hostArchSupported(): boolean {
  return pin() !== undefined;
}
