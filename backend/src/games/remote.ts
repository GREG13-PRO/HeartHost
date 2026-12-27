import net from "node:net";
import WebSocket from "ws";
import { rconCommand } from "../servers/rcon";
import type { ServerEntry } from "../types";

/**
 * Talking to a running server on this computer.
 *
 * The first games here say everything on their console. These are asked: each
 * has a small remote control of its own, reached over 127.0.0.1.
 */

const TIMEOUT_MS = 5_000;

/** Source RCON, which ARK speaks. */
export const sourceRcon = (entry: ServerEntry, command: string): Promise<string> =>
  rconCommand(
    {
      ...entry,
      rcon: {
        enabled: true,
        host: "127.0.0.1",
        port: entry.hosted!.controlPort!,
        password: entry.hosted!.adminPassword!,
      },
    },
    command
  );

/** Rust's own kind: a WebSocket with the password in its address. */
export function webRcon(entry: ServerEntry, command: string, timeoutMs = TIMEOUT_MS): Promise<string> {
  const { controlPort, adminPassword } = entry.hosted!;
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${controlPort}/${encodeURIComponent(adminPassword!)}`);
    // Above a thousand means an answer to somebody; the rest is console output.
    const id = 1001 + Math.floor(Math.random() * 1_000_000);
    let sent = false;
    const end = (settle: () => void) => {
      clearTimeout(timer);
      socket.terminate();
      settle();
    };
    const timer = setTimeout(() => end(() => reject(new Error("Nem érkezett válasz."))), timeoutMs);
    socket.on("open", () => {
      sent = true;
      socket.send(JSON.stringify({ Identifier: id, Message: command, Name: "Hearthost" }));
    });
    socket.on("message", (data) => {
      try {
        const answer = JSON.parse(String(data)) as { Identifier?: number; Message?: unknown };
        if (answer.Identifier === id) end(() => resolve(String(answer.Message ?? "")));
      } catch {
        // Not one of ours.
      }
    });
    socket.on("error", (err) => end(() => reject(err)));
    // Told to quit, it goes without answering.
    socket.on("close", () => end(() => (sent ? resolve("") : reject(new Error("A kapcsolat megszakadt.")))));
  });
}

/** Types into a telnet console and gives back what it says, up to `until`. */
export function telnet(port: number, commands: string[], until: RegExp, timeoutMs = TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    let text = "";
    const end = (settle: () => void) => {
      clearTimeout(timer);
      socket.destroy();
      settle();
    };
    const timer = setTimeout(() => end(() => reject(new Error("Nem érkezett válasz."))), timeoutMs);
    socket.setEncoding("utf-8");
    socket.on("connect", () => socket.write(commands.map((command) => `${command}\r\n`).join("")));
    socket.on("data", (chunk) => {
      text = (text + String(chunk)).slice(-65_536);
      if (until.test(text)) end(() => resolve(text));
    });
    socket.on("error", (err) => end(() => reject(err)));
    socket.on("close", () => end(() => reject(new Error("A kapcsolat megszakadt."))));
  });
}

export async function askHttp(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}
): Promise<unknown> {
  const answer = await fetch(url, {
    method: init.method ?? "GET",
    headers: { ...(init.body === undefined ? {} : { "Content-Type": "application/json" }), ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await answer.text();
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
