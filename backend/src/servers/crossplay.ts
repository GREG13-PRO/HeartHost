import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { lanAddress } from "./connection-doctor";
import { downloadFile } from "./http-download";
import type { ReportProgress } from "./install-progress";
import { requiredJava, sha256File } from "./java-runtime";
import type { ServerEntry, ServerInstallType } from "../types";

/**
 * Letting phones and tablets onto a Java server.
 *
 * Three plugins do it: Geyser translates between the two games, Floodgate lets
 * people in with the account of their phone, and ViaVersion covers for Geyser
 * speaking a newer version than the server does. Phones update by themselves
 * and then need a new Geyser, so they are looked after at every start.
 */

const PLUGINS = "plugins";
const TIMEOUT = 10_000;

interface Plugin {
  file: string;
  newest(): Promise<{ url: string; sha256: string }>;
}

async function ask(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { "User-Agent": "hearthost" }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res;
}

const geyserMc = (project: string, file: string): Plugin => ({
  file,
  newest: async () => {
    const base = `https://download.geysermc.org/v2/projects/${project}/versions`;
    const build = (await (await ask(`${base}/latest/builds/latest`)).json()) as {
      version: string;
      build: number;
      downloads: { spigot: { sha256: string } };
    };
    const at = `${encodeURIComponent(build.version)}/builds/${Number(build.build)}`;
    return { url: `${base}/${at}/downloads/spigot`, sha256: build.downloads.spigot.sha256 };
  },
});

const viaVersion: Plugin = {
  file: "ViaVersion.jar",
  newest: async () => {
    const base = "https://hangar.papermc.io/api/v1/projects/ViaVersion";
    const version = (await (await ask(`${base}/latestrelease`)).text()).trim();
    const { downloads } = (await (await ask(`${base}/versions/${encodeURIComponent(version)}`)).json()) as {
      downloads: { PAPER: { downloadUrl: string; fileInfo: { sha256Hash: string } } };
    };
    return { url: downloads.PAPER.downloadUrl, sha256: downloads.PAPER.fileInfo.sha256Hash };
  },
};

const ALL: Plugin[] = [geyserMc("geyser", "Geyser-Spigot.jar"), geyserMc("floodgate", "floodgate-spigot.jar"), viaVersion];

async function bringUpToDate(folder: string, plugin: Plugin, report?: ReportProgress): Promise<void> {
  const place = path.join(folder, PLUGINS, plugin.file);
  const { url, sha256 } = await plugin.newest();
  if (!/^[0-9a-f]{64}$/i.test(sha256)) throw new Error(`No checksum for ${plugin.file}`);
  const wanted = sha256.toLowerCase();
  if (fs.existsSync(place) && (await sha256File(place)) === wanted) return;
  // Not a .jar yet: a half-finished one must not be taken for a plugin.
  const arriving = `${place}.download`;
  try {
    await downloadFile(url, arriving, { onProgress: (done, total) => report?.("server", done, total) });
    if ((await sha256File(arriving)) !== wanted) throw new Error(`${plugin.file} is not what its makers published`);
    await fsp.rename(arriving, place);
  } finally {
    await fsp.rm(arriving, { force: true }).catch(() => undefined);
  }
}

export const canCrossplay = (type: ServerInstallType): boolean => type === "paper" || type === "purpur";

/** Said before anything is downloaded. */
export async function assertCrossplay(type: ServerInstallType, version: string): Promise<void> {
  if (!canCrossplay(type)) throw new Error("Telefonos játékosokat csak Paper vagy Purpur szerver tud fogadni.");
  if ((await requiredJava(type, version)) < 17) {
    throw new Error("Ez a Minecraft-verzió túl régi ahhoz, hogy telefonról is lehessen rá csatlakozni. Válassz újabbat.");
  }
}

export async function installCrossplay(folder: string, name: string, seats: number, report?: ReportProgress): Promise<void> {
  await fsp.mkdir(path.join(folder, PLUGINS, "Geyser-Spigot"), { recursive: true });
  try {
    for (const plugin of ALL) await bringUpToDate(folder, plugin, report);
  } catch (err) {
    console.error("[crossplay] Download failed:", err);
    throw new Error("A telefonos csatlakozáshoz való bővítményeket nem sikerült letölteni. Ellenőrizd az internetet, és próbáld újra.");
  }
  // Geyser fills in the rest. JSON is good YAML, accents and quotes included.
  // Passed on from the Java side, the second line would be empty and say "Geyser".
  const motd = { "primary-motd": name, "secondary-motd": name, "passthrough-motd": false, "max-players": seats };
  const config = { motd, java: { "auth-type": "floodgate" }, gameplay: { "server-name": name } };
  await fsp.writeFile(path.join(folder, PLUGINS, "Geyser-Spigot", "config.yml"), `${JSON.stringify(config, null, 2)}\n`);
}

/** Geyser takes these over its own file, so that one stays the person's. */
export function crossplayOptions(bedrock: NonNullable<ServerEntry["bedrock"]>, lan = lanAddress()): string {
  const { port, publicAddress } = bedrock;
  // Told nothing, it offers its own addresses and what it finds to be the
  // router's. Told one, it offers only that, and those at home need the other.
  const advertised = publicAddress && [publicAddress, ...(lan ? [lan] : [])].join(",");
  return `-DgeyserUdpPort=${port}${advertised ? ` -DgeyserAdvertiseAddresses=${advertised}` : ""}`;
}

/** Before every start: the newest plugins, and what the server has to be told. */
export async function prepareCrossplay(entry: ServerEntry): Promise<Record<string, string> | undefined> {
  if (!entry.bedrock) return undefined;
  for (const plugin of ALL) {
    // Those on a computer can still play with what is there.
    await bringUpToDate(entry.folder, plugin).catch((err) => console.error(`[crossplay] ${plugin.file}:`, err));
  }
  return {
    JDK_JAVA_OPTIONS: [process.env.JDK_JAVA_OPTIONS, crossplayOptions(entry.bedrock)].filter(Boolean).join(" "),
  };
}
