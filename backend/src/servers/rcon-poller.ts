import { serverRegistry } from "./registry";
import { rconCommand } from "./rcon";
import type { ServerEntry } from "../types";
import { isServerRunning } from "./process-manager";
import { gamePlayers } from "../games/index";

interface PlayersSnapshot {
  online: number;
  max: number;
  names: string[];
  fetchedAt: string;
}

const LIST_RESPONSE_RE = /There are (\d+) of a max(?: of)? (\d+) players online:?\s*(.*)/i;

const cache = new Map<string, PlayersSnapshot>();
let pollTimer: NodeJS.Timeout | null = null;

function parseListResponse(response: string): Omit<PlayersSnapshot, "fetchedAt"> {
  const match = LIST_RESPONSE_RE.exec(response.trim());
  if (!match) {
    return { online: 0, max: 0, names: [] };
  }
  const [, online, max, namesPart] = match;
  const names = namesPart
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  return { online: Number(online), max: Number(max), names };
}

async function pollOne(entry: ServerEntry): Promise<void> {
  try {
    const response = await rconCommand(entry, "list");
    cache.set(entry.id, { ...parseListResponse(response), fetchedAt: new Date().toISOString() });
  } catch {
    // Leave any previous cached snapshot in place; don't thrash the UI on a transient failure.
  }
}

async function pollAll(): Promise<void> {
  const entries = serverRegistry.list().filter((e) => e.rcon.enabled);
  await Promise.all(
    entries.map(async (entry) => {
      if (!(await isServerRunning(entry))) {
        cache.delete(entry.id);
        return;
      }
      await pollOne(entry);
    })
  );
}

/**
 * Asks about one server now instead of at the next round.
 *
 * Its first answer is also the first sign that it has finished loading, and
 * somebody is usually watching for exactly that.
 */
export async function refreshPlayers(entry: ServerEntry): Promise<void> {
  if (entry.rcon.enabled && !cache.has(entry.id)) await pollOne(entry);
}

/** Drops what the previous run of a server answered. */
export function forgetPlayers(serverId: string): void {
  cache.delete(serverId);
}

export function startRconPoller(intervalMs = 15_000): void {
  if (pollTimer) return;
  void pollAll();
  pollTimer = setInterval(() => void pollAll(), intervalMs);
}

export function stopRconPoller(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

export function getCachedPlayers(serverId: string): PlayersSnapshot | undefined {
  // Other games say it on their console instead of answering a question.
  return cache.get(serverId) ?? gamePlayers(serverRegistry.get(serverId));
}
