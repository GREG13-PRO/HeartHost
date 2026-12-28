import dgram from "node:dgram";
import fsp from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { env } from "../config/env";
import type { PortRange } from "../games/game";
import { hostedGame } from "../games/index";
import { lanAddress } from "./connection-doctor";
import { serverRegistry } from "./registry";
import type { ServerEntry } from "../types";

/**
 * Asks the home router to let friends in, so that nobody has to open its
 * settings page. Routers call this UPnP.
 *
 * Only ever for a server somebody asked it for, only for the ports of its game,
 * and only to this computer. The openings are asked for a couple of hours at a
 * time and renewed: should the program vanish, they close by themselves. A port
 * that already leads somewhere else is left alone.
 */

export type RouterProblem =
  /** No router answered, or it does not take such requests. */
  | "none"
  /** The provider shares one public address among many homes. */
  | "shared"
  /** One of the ports already leads to something else. */
  | "taken"
  | "refused";

export interface RouterState {
  open: boolean;
  /** The home's public address, once friends can use it. */
  address: string | null;
  problem: RouterProblem | null;
}

export interface Gateway {
  control: string;
  service: string;
}

interface Port {
  protocol: "TCP" | "UDP";
  port: number;
}

export class RouterError extends Error {
  constructor(public problem: RouterProblem) {
    super(problem);
  }
}

const LEASE_SECONDS = 2 * 60 * 60;
const RENEW_MS = 45 * 60_000;
const SEARCH_MS = 4_000;
const MAX_DESCRIPTION = 256 * 1024;

// ------------------------------------------------------------------- finding it

/** Addresses that mean nothing outside this home, or outside the provider. */
export function isPublicAddress(address: string): boolean {
  if (net.isIPv4(address) === false) return false;
  const [a, b] = address.split(".").map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b < 128) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b < 32) ||
    (a === 192 && b === 168)
  );
}

/**
 * Where a router says its description is.
 *
 * Anything on the network may answer, so only an address of the very machine
 * that answered is believed, and only one inside the home.
 */
export function locationOf(reply: string, sender: string): string | null {
  const found = /^location:\s*(\S+)/im.exec(reply)?.[1];
  if (!found || isPublicAddress(sender)) return null;
  try {
    const url = new URL(found);
    return url.protocol === "http:" && url.hostname === sender ? url.href : null;
  } catch {
    return null;
  }
}

/** The part of a router that opens ports, out of its description. */
export function gatewayIn(xml: string, location: string): Gateway | null {
  for (const [, block] of xml.matchAll(/<service>([\s\S]*?)<\/service>/gi)) {
    const value = (tag: string) => new RegExp(`<${tag}>\\s*([^<]+?)\\s*</${tag}>`, "i").exec(block)?.[1];
    const service = value("serviceType");
    const control = value("controlURL");
    if (!service || !control || !/^urn:schemas-upnp-org:service:WAN(IP|PPP)Connection:\d$/.test(service)) continue;
    try {
      const url = new URL(control.replace(/&amp;/g, "&"), location);
      if (url.host === new URL(location).host) return { control: url.href, service };
    } catch {
      // The next service may be written properly.
    }
  }
  return null;
}

export async function readGateway(location: string): Promise<Gateway | null> {
  const res = await fetch(location, { redirect: "error", signal: AbortSignal.timeout(5_000) });
  const text = await res.text();
  return res.ok && text.length < MAX_DESCRIPTION ? gatewayIn(text, location) : null;
}

/** Calls out on the home network, and takes the first router that can do it. */
export function findGateway(): Promise<Gateway | null> {
  const from = lanAddress();
  if (!from) return Promise.resolve(null);
  return new Promise((resolve) => {
    const socket = dgram.createSocket("udp4");
    const seen = new Set<string>();
    let ended = false;
    const end = (gateway: Gateway | null) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      socket.close();
      resolve(gateway);
    };
    const timer = setTimeout(() => end(null), SEARCH_MS);
    socket.on("error", () => end(null));
    socket.on("message", (data, sender) => {
      const location = locationOf(data.toString("latin1"), sender.address);
      if (!location || seen.has(location) || seen.size >= 10) return;
      seen.add(location);
      readGateway(location)
        .then((gateway) => gateway && end(gateway))
        .catch(() => undefined);
    });
    socket.bind(0, from, () => {
      try {
        socket.setMulticastInterface(from);
      } catch {
        // Then it goes out the usual way.
      }
      const ask = () => {
        if (ended) return;
        for (const what of [
          "urn:schemas-upnp-org:device:InternetGatewayDevice:1",
          "urn:schemas-upnp-org:service:WANIPConnection:1",
          "urn:schemas-upnp-org:service:WANPPPConnection:1",
        ]) {
          const text = `M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${what}\r\n\r\n`;
          socket.send(text, 1900, "239.255.255.250", () => undefined);
        }
      };
      ask();
      // A lost packet is nothing unusual.
      setTimeout(ask, 1_000);
    });
  });
}

// ------------------------------------------------------------------- asking it

class SoapError extends Error {
  constructor(public code: number) {
    super(`UPnP ${code}`);
  }
}

async function call(gateway: Gateway, action: string, values: Record<string, string | number> = {}): Promise<string> {
  const fields = Object.entries(values)
    .map(([name, value]) => `<${name}>${value}</${name}>`)
    .join("");
  const res = await fetch(gateway.control, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": 'text/xml; charset="utf-8"', SOAPAction: `"${gateway.service}#${action}"` },
    body:
      `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" ` +
      `s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>` +
      `<u:${action} xmlns:u="${gateway.service}">${fields}</u:${action}></s:Body></s:Envelope>`,
    signal: AbortSignal.timeout(6_000),
  });
  const text = await res.text();
  if (!res.ok) throw new SoapError(Number(/<errorCode>\s*(\d+)/i.exec(text)?.[1] ?? 0));
  return text;
}

const valueOf = (xml: string, tag: string) => new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`, "i").exec(xml)?.[1] ?? "";

const where = ({ protocol, port }: Port) => ({ NewRemoteHost: "", NewExternalPort: port, NewProtocol: protocol });

/** This computer's address on the side the router is on. */
function addressTowards(gateway: Gateway): Promise<string> {
  const { hostname, port } = new URL(gateway.control);
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: hostname, port: Number(port) || 80 });
    socket.setTimeout(5_000, () => socket.destroy(new Error("timeout")));
    socket.on("error", reject);
    socket.on("connect", () => {
      const address = socket.localAddress!;
      socket.destroy();
      resolve(address);
    });
  });
}

async function openPort(gateway: Gateway, port: Port, client: string): Promise<void> {
  const present = await call(gateway, "GetSpecificPortMappingEntry", where(port)).catch(() => null);
  if (present && valueOf(present, "NewInternalClient") !== client) throw new RouterError("taken");
  const add = (seconds: number) =>
    call(gateway, "AddPortMapping", {
      ...where(port),
      NewInternalPort: port.port,
      NewInternalClient: client,
      NewEnabled: 1,
      NewPortMappingDescription: "Hearthost",
      NewLeaseDuration: seconds,
    });
  try {
    await add(LEASE_SECONDS).catch((err) => {
      // Some only know openings that last until they are closed.
      if (err instanceof SoapError && err.code === 725) return add(0);
      throw err;
    });
  } catch (err) {
    throw new RouterError(err instanceof SoapError && err.code === 718 ? "taken" : "refused");
  }
}

const closePort = (gateway: Gateway, port: Port) => call(gateway, "DeletePortMapping", where(port));

export const portsOf = (ranges: PortRange[]): Port[] =>
  ranges.flatMap(({ protocol, from, to = from }) =>
    Array.from({ length: to - from + 1 }, (_, i) => ({ protocol, port: from + i }))
  );

/** Opens all of them or none, and gives the address friends can use. */
export async function openPorts(gateway: Gateway, ports: Port[]): Promise<string> {
  let address: string;
  try {
    address = valueOf(await call(gateway, "GetExternalIPAddress"), "NewExternalIPAddress");
  } catch {
    throw new RouterError("refused");
  }
  // An opening in this router would only lead to the provider's next one.
  if (!isPublicAddress(address)) throw new RouterError("shared");
  const client = await addressTowards(gateway).catch(() => {
    throw new RouterError("none");
  });
  const opened: Port[] = [];
  try {
    for (const port of ports) {
      await openPort(gateway, port, client);
      opened.push(port);
    }
  } catch (err) {
    for (const port of opened) await closePort(gateway, port).catch(() => undefined);
    throw err;
  }
  return address;
}

export async function closePorts(gateway: Gateway, ports: Port[]): Promise<void> {
  await Promise.allSettled(ports.map((port) => closePort(gateway, port)));
}

// ------------------------------------------------------------- server by server

interface Opening {
  gateway: Gateway;
  ports: Port[];
}

const openings = new Map<string, Opening>();
const states = new Map<string, RouterState>();
/** One thing at a time, so that closing cannot overtake opening. */
let queue: Promise<unknown> = Promise.resolve();
let timer: ReturnType<typeof setInterval> | null = null;

const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
  const mine = queue.then(work);
  queue = mine.catch(() => undefined);
  return mine;
};

const enabledPath = () => path.join(env.dataDir, "router.json");

async function readEnabled(): Promise<string[]> {
  try {
    const ids = JSON.parse(await fsp.readFile(enabledPath(), "utf-8")) as unknown;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

async function setEnabled(id: string, on: boolean): Promise<void> {
  const others = (await readEnabled()).filter((other) => other !== id);
  await fsp.writeFile(enabledPath(), JSON.stringify(on ? [...others, id] : others), "utf-8");
}

const wantedPorts = (entry: ServerEntry): Port[] => {
  const ranges = entry.hosted && hostedGame(entry.game)?.routerPorts?.(entry.hosted);
  return ranges ? portsOf(ranges) : [];
};

export const routerState = (serverId: string): RouterState =>
  states.get(serverId) ?? { open: false, address: null, problem: null };

export const canOpenRouter = (entry: ServerEntry): boolean => wantedPorts(entry).length > 0;

async function open(entry: ServerEntry, find: typeof findGateway): Promise<RouterState> {
  const ports = wantedPorts(entry);
  const before = openings.get(entry.id);
  let state: RouterState;
  try {
    const gateway = await find();
    if (!gateway) throw new RouterError("none");
    // The ports of a server can change; the old ones are of no use then.
    const gone = before?.ports.filter((old) => !ports.some((p) => p.port === old.port && p.protocol === old.protocol));
    if (before && gone?.length) await closePorts(before.gateway, gone);
    const address = await openPorts(gateway, ports);
    openings.set(entry.id, { gateway, ports });
    if (hostedGame(entry.game)?.announces) {
      serverRegistry.setPublicAddress(entry.id, `${address}:${entry.hosted!.port}`);
    }
    state = { open: true, address, problem: null };
  } catch (err) {
    openings.delete(entry.id);
    state = { open: false, address: null, problem: err instanceof RouterError ? err.problem : "none" };
  }
  states.set(entry.id, state);
  return state;
}

/** Asks for the ports of every server that wants them, new and old alike. */
const renew = (find: typeof findGateway) =>
  inTurn(async () => {
    for (const id of await readEnabled()) {
      const entry = serverRegistry.get(id);
      if (entry && canOpenRouter(entry)) await open(entry, find);
    }
  });

function keepRenewing(find: typeof findGateway): void {
  timer ??= setInterval(() => void renew(find).catch(() => undefined), RENEW_MS);
  timer.unref();
}

export const openRouter = (entry: ServerEntry, find = findGateway): Promise<RouterState> =>
  inTurn(async () => {
    const state = await open(entry, find);
    // What did not work is not tried again behind anybody's back.
    await setEnabled(entry.id, state.open);
    if (state.open) keepRenewing(find);
    return state;
  });

export const closeRouter = (serverId: string): Promise<RouterState> =>
  inTurn(async () => {
    const opening = openings.get(serverId);
    if (opening) await closePorts(opening.gateway, opening.ports);
    const address = states.get(serverId)?.address;
    openings.delete(serverId);
    states.delete(serverId);
    // The same address may still be in use through a tunnel, which names it again.
    const entry = serverRegistry.get(serverId);
    if (address && entry?.hosted?.publicAddress === `${address}:${entry?.hosted?.port}`) {
      serverRegistry.setPublicAddress(serverId, undefined);
    }
    await setEnabled(serverId, false);
    return routerState(serverId);
  });

/** Opens again what was open when the program last closed. */
export async function resumeRouter(find = findGateway): Promise<void> {
  if ((await readEnabled()).length === 0) return;
  keepRenewing(find);
  await renew(find);
}

/** Closes them all with the program, and remembers which they were. */
export async function closeRouterOnShutdown(): Promise<void> {
  if (timer) clearInterval(timer);
  timer = null;
  await Promise.allSettled([...openings.values()].map(({ gateway, ports }) => closePorts(gateway, ports)));
  openings.clear();
}
