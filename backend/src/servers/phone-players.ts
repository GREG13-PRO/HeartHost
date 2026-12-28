import fsp from "node:fs/promises";
import path from "node:path";
import { allowlistFile } from "../games/bedrock";
import { isServerRunning, sendCommand } from "./process-manager";
import type { ServerEntry } from "../types";

/**
 * Who may come in from a phone.
 *
 * Mojang's own server takes the name as it is. On a Java server a phone player
 * is known by a number, which their name has to be exchanged for: Geyser's
 * makers keep the ones that ever joined any server through it.
 */

const API = "https://api.geysermc.org/v2";
/** Names on Xbox can have accents and spaces, and a number to tell them apart. */
export const GAMERTAG_RE = /^[\p{L}\p{N}][\p{L}\p{N} _'#-]{0,19}$/u;

/** What Floodgate makes of a name, to fit in with those of the Java players. */
export const floodgateName = (gamertag: string): string => `.${gamertag.replace(/ /g, "_")}`.slice(0, 16);

export function floodgateUuid(xuid: bigint): string {
  const hex = xuid.toString(16).padStart(32, "0");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

interface Person {
  uuid?: string;
  name?: string;
}

async function readList(file: string): Promise<Person[]> {
  try {
    const list = JSON.parse(await fsp.readFile(file, "utf-8")) as unknown;
    return Array.isArray(list) ? (list as Person[]) : [];
  } catch {
    return [];
  }
}

/** Null when nobody there has heard of it either. */
async function ask(what: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(`${API}/${what}`, { headers: { "User-Agent": "hearthost" }, signal: AbortSignal.timeout(8_000) });
  const text = await res.text();
  if (!res.ok) return null;
  // Too long a number for JavaScript, which would quietly round it.
  return JSON.parse(text.replace(/:\s*(\d{15,})/g, ':"$1"')) as Record<string, unknown>;
}

async function findPerson(entry: ServerEntry, gamertag: string): Promise<Person | null> {
  const name = floodgateName(gamertag);
  const same = (other?: string) => other?.toLowerCase() === name.toLowerCase();
  const seen = (await readList(path.join(entry.folder, "usercache.json"))).find((person) => same(person.name));
  if (seen?.uuid) return { uuid: seen.uuid, name: seen.name };
  const found = await ask(`xbox/xuid/${encodeURIComponent(gamertag)}`);
  if (!/^\d{1,20}$/.test(String(found?.xuid))) return null;
  const xuid = BigInt(String(found!.xuid));
  // Somebody who tied it to a Java account comes in as that one.
  const linked = await ask(`link/bedrock/${xuid}`).catch(() => null);
  if (typeof linked?.java_id === "string" && typeof linked.java_name === "string") {
    return { uuid: linked.java_id, name: linked.java_name };
  }
  return { uuid: floodgateUuid(xuid), name };
}

/** Changes the list in its file, which works while the server is off as well. */
export async function allowFromPhone(entry: ServerEntry, gamertag: string, allowed: boolean): Promise<boolean> {
  const own = entry.game === "minecraft-bedrock";
  const file = own ? allowlistFile(entry) : path.join(entry.folder, "whitelist.json");
  const list = await readList(file);
  const others = (name: string, uuid?: string) =>
    list.filter((person) => person.name?.toLowerCase() !== name.toLowerCase() && (!uuid || person.uuid !== uuid));
  let changed: unknown[];
  if (!allowed) {
    changed = others(gamertag);
  } else if (own) {
    changed = [...others(gamertag), { ignoresPlayerLimit: false, name: gamertag }];
  } else {
    const person = await findPerson(entry, gamertag);
    if (!person) return false;
    changed = [...others(person.name!, person.uuid), person];
  }
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify(changed, null, 2), "utf-8");
  if (await isServerRunning(entry)) await sendCommand(entry, own ? "allowlist reload" : "whitelist reload");
  return true;
}

