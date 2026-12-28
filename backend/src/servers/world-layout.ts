import fs from "node:fs";
import path from "node:path";
import { readProperties } from "./properties";
import type { ServerEntry } from "../types";

/**
 * Where a world keeps its parts, which has changed twice.
 *
 * Vanilla used to put the Nether and the End inside the world folder as DIM-1 and
 * DIM1, and Bukkit-family servers in sibling folders. Minecraft 26 has one layout
 * for both: every dimension under `dimensions/minecraft/`, the players' files under
 * `players/`, and the game rules and the seed in files of their own rather than in
 * level.dat. All of them are looked for, newest first.
 */

export type Dimension = "overworld" | "nether" | "end";

export function levelName(entry: ServerEntry): string {
  return readProperties(path.join(entry.folder, "server.properties"))["level-name"] || "world";
}

/** The world folder the server is actually loading, not an assumed "world". */
export function worldDir(entry: ServerEntry): string {
  return path.join(entry.folder, levelName(entry));
}

/** Region folders relative to the server folder, with forward slashes. */
export function regionDirs(world: string, dim: Dimension): string[] {
  switch (dim) {
    case "overworld":
      return [`${world}/dimensions/minecraft/overworld/region`, `${world}/region`];
    case "nether":
      return [`${world}/dimensions/minecraft/the_nether/region`, `${world}_nether/DIM-1/region`, `${world}/DIM-1/region`];
    case "end":
      return [`${world}/dimensions/minecraft/the_end/region`, `${world}_the_end/DIM1/region`, `${world}/DIM1/region`];
  }
}

/** The first of a player's possible files that is there. */
export function playerFile(world: string, kind: "data" | "stats", file: string): string | null {
  const places = kind === "data" ? [path.join("players", "data"), "playerdata"] : [path.join("players", "stats"), "stats"];
  return places.map((place) => path.join(world, place, file)).find((full) => fs.existsSync(full)) ?? null;
}

/**
 * One of the files that used to be a part of level.dat, such as `game_rules.dat`.
 * Paper keeps them per dimension, vanilla once for the world.
 */
export function savedDataFile(world: string, name: string): string | null {
  return (
    [
      path.join(world, "dimensions", "minecraft", "overworld", "data", "minecraft", name),
      path.join(world, "data", "minecraft", name),
    ].find((full) => fs.existsSync(full)) ?? null
  );
}
