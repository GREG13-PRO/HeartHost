import fs from "node:fs";
import fsp from "node:fs/promises";
import http, { type RequestListener } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Router } from "express";
import { env } from "./config/env";
import { lanAddress } from "./servers/connection-doctor";
import { setupConsoleWebSocket } from "./ws/console-ws";

/**
 * Lets others on the home network open this panel, to look after the servers
 * together.
 *
 * The desktop app's panel only listens to its own computer. Switched on, it
 * also listens on the computer's address on the local network, and there only
 * to computers of that same network. Whoever comes in that way signs in with an
 * account of their own: the app's way in without a password needs a secret that
 * never leaves this computer.
 *
 * Off until an admin says otherwise. A panel that already listens everywhere,
 * as on a server without the app, has no use for it.
 */

export type LanProblem = "taken" | "none";

export interface LanState {
  /** Whether there is anything to switch here. */
  available: boolean;
  enabled: boolean;
  address: string | null;
  port: number;
  problem: LanProblem | null;
}

const ROUND_MS = 15_000;
const settingsPath = () => path.join(env.dataDir, "lan-access.json");

export interface Listener {
  address: string;
  close(): Promise<void>;
}

const numberOf = (address: string) => address.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);

/** Whether both are on the network that the mask describes. */
export function sameNetwork(a: string, b: string, netmask: string): boolean {
  const plain = b.replace(/^::ffff:/, "");
  if (!net.isIPv4(a) || !net.isIPv4(plain) || !net.isIPv4(netmask)) return false;
  const size = 2 ** 32 - numberOf(netmask);
  return Math.floor(numberOf(a) / size) === Math.floor(numberOf(plain) / size);
}

function isNeighbour(own: string, other: string): boolean {
  const card = Object.values(os.networkInterfaces())
    .flatMap((addresses) => addresses ?? [])
    .find(({ address }) => address === own);
  return card !== undefined && sameNetwork(own, other, card.netmask);
}

export async function listenOn(
  app: RequestListener,
  address: string,
  port: number,
  allows = (other: string) => isNeighbour(address, other)
): Promise<Listener> {
  const server = http.createServer(app);
  setupConsoleWebSocket(server);
  const open = new Set<net.Socket>();
  server.on("connection", (socket) => {
    if (!allows(socket.remoteAddress ?? "")) return void socket.destroy();
    open.add(socket);
    socket.on("close", () => open.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, address, () => resolve());
  });
  server.on("error", (err) => console.error("[lan]", err));
  return {
    address,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        // Consoles that are open would otherwise stay so.
        for (const socket of open) socket.destroy();
      }),
  };
}

const available = env.host === "127.0.0.1";
let app: RequestListener | null = null;
let listener: Listener | null = null;
let problem: LanProblem | null = null;

function isEnabled(): boolean {
  try {
    return (JSON.parse(fs.readFileSync(settingsPath(), "utf-8")) as { enabled?: unknown }).enabled === true;
  } catch {
    return false;
  }
}

async function bringInLine(): Promise<void> {
  const address = available && app && isEnabled() ? lanAddress() : null;
  if (listener && listener.address !== address) {
    const old = listener;
    listener = null;
    await old.close();
  }
  problem = isEnabled() && !address ? "none" : null;
  if (!address || !app || listener) return;
  try {
    listener = await listenOn(app, address, env.port);
  } catch (err) {
    problem = "taken";
    console.error("[lan]", err);
  }
}

// One after the other, so that two presses never open it twice.
let queue: Promise<void> = Promise.resolve();
const sync = () => (queue = queue.then(bringInLine).catch((err) => console.error("[lan]", err)));

export function startLanAccess(listen: RequestListener): void {
  if (!available) return;
  app = listen;
  void sync();
  // The router may hand this computer another address at any time.
  setInterval(() => void sync(), ROUND_MS).unref();
}

const state = (): LanState => ({
  available,
  enabled: available && isEnabled(),
  address: listener?.address ?? null,
  port: env.port,
  problem,
});

/** For admins only; see routes/index.ts. */
export const lanAccessRouter = Router();

lanAccessRouter.get("/", (_req, res) => {
  res.json(state());
});

lanAccessRouter.put("/", async (req, res) => {
  if (!available || typeof req.body?.enabled !== "boolean") {
    res.status(400).json({ error: "Ez itt nem kapcsolható." });
    return;
  }
  try {
    await fsp.writeFile(settingsPath(), JSON.stringify({ enabled: req.body.enabled }), "utf-8");
    // Answered first when switching off, in case it was asked from over there.
    if (!req.body.enabled) {
      res.json({ ...state(), address: null, problem: null });
      void sync();
      return;
    }
    await sync();
    res.json(state());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});
