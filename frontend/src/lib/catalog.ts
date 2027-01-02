import type { Game } from "../types";

/**
 * Games people rent servers for, and how far each of them is from running here.
 *
 * Kept in the program rather than fetched: it has to be there without internet,
 * and whether a game works is a matter of this version anyway.
 */

export const CATEGORIES = ["survival", "building", "shooter", "driving", "voice"] as const;
export type Category = (typeof CATEGORIES)[number];

export type Status =
  /** Can be made in the wizard. */
  | "ready"
  /** Its server program is free to download, so it can be added. */
  | "planned"
  /** Its server needs an account that owns the game, or a copy of its own. */
  | "account"
  /** Its makers only let hosting companies run servers. */
  | "rent"
  /** Not looked into yet. */
  | "unknown";

export interface CatalogGame {
  name: string;
  category: Category;
  status: Status;
  /** For the ones the wizard can make. */
  game?: Game;
  /** What else people type when they look for it. */
  also?: string;
}

const list = (category: Category, status: Status, names: string): CatalogGame[] =>
  names.split("|").map((entry) => {
    const [name, also] = entry.split("=");
    return { name, category, status, also };
  });

export const CATALOG: CatalogGame[] = [
  { name: "Minecraft", category: "building", status: "ready", game: "minecraft", also: "java paper fabric forge spigot mod" },
  { name: "Minecraft Bedrock", category: "building", status: "ready", game: "minecraft-bedrock", also: "pe mobil telefon tablet xbox" },
  { name: "Valheim", category: "survival", status: "ready", game: "valheim", also: "viking" },
  { name: "Terraria", category: "building", status: "ready", game: "terraria" },
  { name: "Core Keeper", category: "building", status: "ready", game: "core-keeper" },
  { name: "Palworld", category: "survival", status: "ready", game: "palworld" },
  { name: "ARK: Survival Ascended", category: "survival", status: "ready", game: "ark-sa", also: "asa" },
  { name: "ARK: Survival Evolved", category: "survival", status: "ready", game: "ark-se", also: "ase" },
  { name: "Rust", category: "survival", status: "ready", game: "rust" },
  { name: "7 Days to Die", category: "survival", status: "ready", game: "7-days-to-die", also: "7dtd seven zombi" },
  { name: "Farming Simulator 25", category: "driving", status: "ready", game: "farming-25", also: "fs25 ls25 traktor" },
  { name: "Farming Simulator 22", category: "driving", status: "ready", game: "farming-22", also: "fs22 ls22 traktor" },
  { name: "Farming Simulator 19", category: "driving", status: "ready", game: "farming-19", also: "fs19 ls19 traktor" },
  { name: "Farming Simulator 17", category: "driving", status: "ready", game: "farming-17", also: "fs17 ls17 traktor" },
  { name: "TeamSpeak", category: "voice", status: "ready", game: "teamspeak", also: "ts ts3 ts6" },
  { name: "Avorion", category: "building", status: "ready", game: "avorion", also: "űr space" },
  { name: "Necesse", category: "survival", status: "ready", game: "necesse" },
  { name: "Vintage Story", category: "survival", status: "ready", game: "vintage-story" },
  { name: "Barotrauma", category: "survival", status: "ready", game: "barotrauma", also: "tengeralattjáró submarine" },
  { name: "Mindustry", category: "building", status: "ready", game: "mindustry", also: "gyár factory tower defense" },
  { name: "Luanti", category: "building", status: "ready", game: "luanti", also: "minetest mineclonia ingyenes free" },
  { name: "V Rising", category: "survival", status: "ready", game: "v-rising", also: "vrising vámpír" },
  { name: "Sons of the Forest", category: "survival", status: "ready", game: "sons-of-the-forest", also: "sotf" },
  { name: "The Forest", category: "survival", status: "ready", game: "the-forest" },
  { name: "Abiotic Factor", category: "survival", status: "ready", game: "abiotic-factor" },
  { name: "Enshrouded", category: "survival", status: "ready", game: "enshrouded" },
  { name: "Project Zomboid", category: "survival", status: "ready", game: "project-zomboid", also: "pz zombi" },
  { name: "Satisfactory", category: "building", status: "ready", game: "satisfactory", also: "gyár" },
  { name: "Counter-Strike: Source", category: "shooter", status: "ready", game: "counter-strike-source", also: "cs css" },
  { name: "Garry's Mod", category: "shooter", status: "ready", game: "garrys-mod", also: "gmod" },
  { name: "Team Fortress 2", category: "shooter", status: "ready", game: "team-fortress-2", also: "tf2" },
  { name: "Left 4 Dead 2", category: "shooter", status: "ready", game: "left-4-dead-2", also: "l4d2 left for dead zombi" },
  { name: "Half-Life 2: Deathmatch", category: "shooter", status: "ready", game: "half-life-2-deathmatch", also: "hl2dm hl2" },
  { name: "Day of Defeat: Source", category: "shooter", status: "ready", game: "day-of-defeat-source", also: "dods" },
  { name: "Wreckfest", category: "driving", status: "ready", game: "wreckfest", also: "autó" },
  ...list(
    "survival",
    "planned",
    "ATLAS|SCUM|Conan Exiles=enhanced|Icarus|The Isle|Soulmask|Myth of Empires|Last Oasis|VEIN|RuneScape: Dragonwilds|The Lord of the Rings: Return to Moria=lotr gyűrűk ura"
  ),
  ...list("survival", "account", "DayZ|Don't Starve Together=dst|Unturned"),
  ...list("survival", "rent", "Rust Console Edition=playstation xbox ps5"),
  ...list(
    "survival",
    "unknown",
    "ARK: Survival of the Fittest|PixARK|Path of Titans|Subsistence|Dead Matter|Dysterra|Bellwright|Dark and Light|Citadel: Forged with Fire|Outpost Zero|Voyagers of Nera|StarRupture|Dune: Awakening|Windrose|Echoes of Elysium|Guardians of the Wild Sky|Aloft|Wardens of Avalon"
  ),
  ...list(
    "building",
    "planned",
    "Factorio|Space Engineers|ASTRONEER|Empyrion – Galactic Survival"
  ),
  ...list("building", "account", "Starbound|Eco"),
  ...list("building", "unknown", "Hytale|Medieval Engineers|Craftopia|Ylands"),
  ...list(
    "shooter",
    "planned",
    "Arma Reforger|Killing Floor 2=kf2|MORDHAU|FiveM=gta v 5 grand theft auto|RedM=red dead redemption rdr2"
  ),
  ...list("shooter", "account", "Arma 3|Red Orchestra 2"),
  ...list("shooter", "rent", "Hell Let Loose=hll"),
  ...list(
    "shooter",
    "unknown",
    "'83|Arma 2: Operation Arrowhead|Chivalry 2|DUCKSIDE|LEAP|Operation: Harsh Doorstop|Sniper Elite: Resistance"
  ),
  ...list(
    "driving",
    "planned",
    "Euro Truck Simulator 2=ets2 kamion|American Truck Simulator=ats kamion"
  ),
  ...list("driving", "account", "Assetto Corsa Competizione=acc autó"),
];

/** The name its icon and description are kept under. */
export const gameSlug = (name: string): string =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const ORDER: Status[] = ["ready", "planned", "account", "rent", "unknown"];

/** Without accents, capitals and punctuation, so "gmod" and "Garrys" both hit. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f'’:–-]/g, "")
    .toLowerCase();

/** Every word has to be found somewhere; what can be made comes first. */
export function searchCatalog(query: string, category: Category | null): CatalogGame[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return CATALOG.filter((entry) => {
    if (category && entry.category !== category) return false;
    const text = plain(`${entry.name} ${entry.also ?? ""}`);
    return words.every((word) => text.includes(word));
  }).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
}
