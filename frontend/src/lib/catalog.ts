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
  { name: "Valheim", category: "survival", status: "ready", game: "valheim", also: "viking" },
  { name: "Terraria", category: "building", status: "ready", game: "terraria" },
  { name: "Core Keeper", category: "building", status: "ready", game: "core-keeper" },
  ...list(
    "survival",
    "planned",
    "Palworld|ARK: Survival Ascended=asa|ARK: Survival Evolved=ase|ATLAS|Rust|7 Days to Die=7dtd seven zombi|SCUM|Conan Exiles|Enshrouded|V Rising=vrising|Sons of the Forest|The Forest|Project Zomboid=pz zombi|Icarus|Abiotic Factor|The Isle|Soulmask|Myth of Empires|Last Oasis|Don't Starve Together=dst|Unturned|VEIN|RuneScape: Dragonwilds|The Lord of the Rings: Return to Moria=lotr gyűrűk ura"
  ),
  ...list("survival", "account", "DayZ"),
  ...list("survival", "rent", "Rust Console Edition=playstation xbox ps5"),
  ...list(
    "survival",
    "unknown",
    "ARK: Survival of the Fittest|Conan Exiles Enhanced|PixARK|Path of Titans|Subsistence|Dead Matter|Dysterra|Bellwright|Dark and Light|Citadel: Forged with Fire|Outpost Zero|Voyagers of Nera|StarRupture|Dune: Awakening|Windrose|Echoes of Elysium|Guardians of the Wild Sky|Aloft|Wardens of Avalon"
  ),
  ...list(
    "building",
    "planned",
    "Minecraft Bedrock=pe mobil telefon xbox|Satisfactory|Factorio|Space Engineers|ASTRONEER|Eco|Empyrion – Galactic Survival|Avorion"
  ),
  ...list("building", "account", "Starbound"),
  ...list("building", "unknown", "Hytale|Medieval Engineers|Craftopia|Ylands"),
  ...list(
    "shooter",
    "planned",
    "Arma Reforger|Counter-Strike: Source=cs css|Team Fortress 2=tf2|Garry's Mod=gmod|Killing Floor 2=kf2|MORDHAU|FiveM=gta v 5 grand theft auto|RedM=red dead redemption rdr2"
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
    "Euro Truck Simulator 2=ets2 kamion|American Truck Simulator=ats kamion|Wreckfest=autó"
  ),
  ...list(
    "driving",
    "account",
    "Assetto Corsa Competizione=acc autó|Farming Simulator 25=fs25 ls25 traktor|Farming Simulator 22=fs22 ls22 traktor|Farming Simulator 19=fs19 ls19 traktor|Farming Simulator 17=fs17 ls17 traktor"
  ),
  ...list("voice", "planned", "TeamSpeak=ts ts3 ts6"),
];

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
