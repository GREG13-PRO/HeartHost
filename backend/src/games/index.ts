import { abioticFactor } from "./abiotic-factor";
import { arkAscended, arkEvolved } from "./ark";
import { avorion } from "./avorion";
import { barotrauma } from "./barotrauma";
import { bedrock } from "./bedrock";
import { coreKeeper } from "./core-keeper";
import { enshrouded } from "./enshrouded";
import { farming17, farming19, farming22, farming25 } from "./farming";
import { emptyState, type GameState, type HostedGame } from "./game";
import { luanti } from "./luanti";
import { mindustry } from "./mindustry";
import { necesse } from "./necesse";
import { palworld } from "./palworld";
import { projectZomboid } from "./project-zomboid";
import { rust } from "./rust";
import { satisfactory } from "./satisfactory";
import { sevenDays } from "./seven-days";
import { sonsOfTheForest } from "./sons-of-the-forest";
import {
  counterStrikeSource,
  dayOfDefeatSource,
  garrysMod,
  halfLife2Deathmatch,
  left4Dead2,
  teamFortress2,
} from "./source-engine";
import { teamspeak } from "./teamspeak";
import { terraria } from "./terraria";
import { theForest } from "./the-forest";
import { vRising } from "./v-rising";
import { valheim } from "./valheim";
import { vintageStory } from "./vintage-story";
import { wreckfest } from "./wreckfest";
import type { Game, ServerEntry } from "../types";

/** Every game besides Minecraft, in the order they are offered. */
export const HOSTED_GAMES: HostedGame[] = [
  bedrock,
  valheim,
  terraria,
  coreKeeper,
  palworld,
  teamspeak,
  arkAscended,
  arkEvolved,
  rust,
  sevenDays,
  avorion,
  necesse,
  vintageStory,
  barotrauma,
  mindustry,
  luanti,
  vRising,
  sonsOfTheForest,
  theForest,
  abioticFactor,
  enshrouded,
  projectZomboid,
  satisfactory,
  counterStrikeSource,
  garrysMod,
  teamFortress2,
  left4Dead2,
  halfLife2Deathmatch,
  dayOfDefeatSource,
  wreckfest,
  farming25,
  farming22,
  farming19,
  farming17,
];

export const hostedGame = (id: Game | string): HostedGame | undefined => HOSTED_GAMES.find((game) => game.id === id);

/**
 * What the running servers have said about themselves. Kept in memory: a server
 * is a child of this process and neither outlives the other.
 */
const states = new Map<string, GameState>();

export interface Watcher {
  /** Takes output as it comes, and gives back what is worth keeping of it. */
  output: (chunk: Buffer) => Buffer;
  /** Gives back what it had left without the end of its line. */
  ended: () => Buffer;
}

/** Starts listening to a fresh run. */
export function watchGame(game: HostedGame, serverId: string): Watcher {
  const state = emptyState();
  states.set(serverId, state);
  // Bytes, not text: a chunk can end in the middle of an accented letter.
  let rest: Buffer = Buffer.alloc(0);
  return {
    output: (chunk) => {
      const all = Buffer.concat([rest, chunk]);
      const end = all.lastIndexOf(10) + 1;
      rest = Buffer.from(all.subarray(Math.max(end, all.length - 8192)));
      const lines = all.subarray(0, end).toString("utf-8").split("\n");
      lines.pop();
      const kept = lines.filter((line) => {
        const text = line.replace(/\r$/, "");
        game.read(state, text);
        return !game.isNoise?.(text);
      });
      return Buffer.from(kept.map((line) => line + "\n").join(""), "utf-8");
    },
    ended: () => {
      if (states.get(serverId) === state) states.delete(serverId);
      return rest;
    },
  };
}

const PROBE_MS = 5_000;

/** Keeps asking a server how it is, for as long as this run of it lasts. */
export function probeGame(game: HostedGame, entry: ServerEntry, everyMs = PROBE_MS): void {
  const state = states.get(entry.id);
  if (!game.probe || !state) return;
  const ask = async () => {
    if (states.get(entry.id) !== state) return;
    // It does not answer while it loads, or while it is busy saving.
    await game.probe!(entry, state).catch(() => undefined);
    setTimeout(() => void ask(), everyMs).unref();
  };
  void ask();
}

export const gameState = (serverId: string): GameState | null => states.get(serverId) ?? null;

/** The same shape RCON gives for Minecraft, and undefined until it has loaded. */
export function gamePlayers(entry: ServerEntry | undefined) {
  const game = entry && hostedGame(entry.game);
  const state = entry && states.get(entry.id);
  if (!game || !state?.ready) return undefined;
  const names = [...state.names.values()];
  return {
    online: Math.max(names.length, state.players),
    max: game.maxPlayers,
    names,
    fetchedAt: new Date().toISOString(),
  };
}
