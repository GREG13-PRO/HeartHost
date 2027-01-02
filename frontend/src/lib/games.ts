import type { Game } from "../types";
import { getLanguage } from "./i18n";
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
const HOSTED_TABS: Tab[] = ["overview", "console", "connection", "files", "schedules", "settings"];

export const gameHasTab = (serverId: string, tab: Tab): boolean =>
  gameOf(serverId) === "minecraft" || HOSTED_TABS.includes(tab);

/** Run from a web page of the game's own, which tells us nothing about who is in. */
export const isFarming = (game: Game): boolean => game.startsWith("farming-");

/** Every round starts from the beginning, or the game keeps its own saves: nothing to copy from here. */
const NO_BACKUP: Game[] = [
  "counter-strike-source",
  "garrys-mod",
  "team-fortress-2",
  "left-4-dead-2",
  "half-life-2-deathmatch",
  "day-of-defeat-source",
  "wreckfest",
];
export const gameHasBackups = (game: Game): boolean => !isFarming(game) && !NO_BACKUP.includes(game);

/** Whether its console can be typed into. The others only print. */
export const gameTakesCommands = (serverId: string): boolean =>
  ["minecraft", "minecraft-bedrock", "terraria", "project-zomboid", "necesse", "vintage-story", "mindustry"].includes(gameOf(serverId));

/** "2 GB" the way the reader's language writes it. */
export function sizeText(mb: number): string {
  const [value, unit] = mb >= 1000 ? [mb / 1000, "gigabyte"] : [mb, "megabyte"];
  return new Intl.NumberFormat(getLanguage(), { style: "unit", unit, maximumFractionDigits: 1 }).format(value);
}
