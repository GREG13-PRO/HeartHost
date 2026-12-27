import type { Game } from "../types";
import type { Tab } from "./server-tabs";

/**
 * Which game each server runs.
 *
 * Noted down whenever a server arrives from the backend, so that whoever draws
 * a menu or a tab can ask by id instead of being handed the whole server.
 */
const games = new Map<string, Game>();

export function rememberGame<T extends { id: string; game?: Game }>(server: T): T {
  games.set(server.id, server.game ?? "minecraft");
  return server;
}

export const gameOf = (serverId: string): Game => games.get(serverId) ?? "minecraft";

/** The rest are about plugins, worlds and files that only Minecraft has. */
const VALHEIM_TABS: Tab[] = ["overview", "console", "connection", "files", "schedules", "settings"];

export const gameHasTab = (serverId: string, tab: Tab): boolean =>
  gameOf(serverId) === "minecraft" || VALHEIM_TABS.includes(tab);
