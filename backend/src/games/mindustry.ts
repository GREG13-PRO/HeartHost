import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { downloadFile, fetchJson } from "../servers/http-download";
import { assertSha256, ensureJavaRelease, javaRelease } from "../servers/java-runtime";
import { asciiName, GameError, onWindows, saveDir, type GameState, type HostedGame } from "./game";
import { freePort, isTcpFree, isUdpFree } from "./game-files";
import { versionedApp } from "./versioned-app";
import type { HostedConfig } from "../types";

/**
 * Running a Mindustry server, on Windows.
 *
 * From the makers' releases on GitHub: one Java program, checked against the
 * digest GitHub publishes. It keeps everything in a folder called config where
 * it is started, and what it should do is given as its first commands. It has
 * no password.
 */

const RELEASE_URL = "https://api.github.com/repos/Anuken/Mindustry/releases/latest";
const ASSET = "server-release.jar";
const JAVA = 25;
const MAX_PLAYERS = 16;
/** The slot a game is saved in when it is told to. */
const SLOT = "hearthost";

/** The version and its digest. The address is made here. */
export function newestRelease(answer: unknown): { version: string; url: string; sha256: string } | null {
  const { tag_name, assets } = (answer ?? {}) as { tag_name?: unknown; assets?: { name?: unknown; digest?: unknown }[] };
  const version = String(tag_name ?? "");
  const digest = Array.isArray(assets) ? String(assets.find((asset) => asset.name === ASSET)?.digest ?? "") : "";
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(digest)?.[1];
  if (!/^v\d+(?:\.\d+)*$/.test(version) || !sha256) return null;
  return { version, sha256, url: `https://github.com/Anuken/Mindustry/releases/download/${version}/${ASSET}` };
}

const app = versionedApp({
  folder: "mindustry",
  label: "Mindustry",
  exe: ASSET,
  newest: async () => {
    const release = newestRelease(await fetchJson(RELEASE_URL));
    return (
      release && {
        version: release.version,
        fetch: async (target, _staging, report) => {
          const file = path.join(target, ASSET);
          await downloadFile(release.url, file, { onProgress: (received, total) => report?.("server", received, total) });
          await assertSha256(file, release.sha256);
        },
      }
    );
  },
  alongside: async (report) => {
    await ensureJavaRelease(JAVA, (received, total) => report?.("java", received, total));
  },
  complete: () => javaRelease(JAVA) !== null,
});

/** Its own maps that suit a mode. For survival it picks one itself. */
const MAPS: Record<string, string[]> = {
  sandbox: ["Maze", "Islands", "Fork", "Triad", "Archipelago"],
  pvp: ["Veins", "Glacier", "Passage"],
};

/** The commands it begins with; a comma ends each of them. */
export function firstCommands(name: string, config: HostedConfig, slot: string | null): string {
  const maps = MAPS[config.preset];
  const fresh = maps ? `host ${maps[crypto.randomInt(maps.length)]} ${config.preset}` : "host";
  return [
    // A name in square brackets would be a colour.
    `config name ${asciiName(name).replace(/[,[\]]/g, " ").trim() || "Hearthost"}`,
    `config port ${config.port}`,
    "config autosave true",
    "config autoPause true",
    `playerlimit ${MAX_PLAYERS}`,
    slot ? `load ${slot}` : fresh,
  ].join(",");
}

/** The slot written last, be it ours or one the server saved by itself. */
export function newestSlot(folder: string): string | null {
  try {
    const [newest] = fs
      .readdirSync(folder)
      .filter((file) => /^[\w-]+\.msav$/.test(file))
      .map((file) => ({ file, ...fs.statSync(path.join(folder, file)) }))
      .filter(({ size }) => size > 0)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    return newest ? newest.file.replace(/\.msav$/, "") : null;
  } catch {
    return null;
  }
}

const savesDir = (save: string) => path.join(save, "config", "saves");

/** "[12-30-2026 14:38:17] [I] …", in colours. */
export function readLine(state: GameState, raw: string): void {
  // eslint-disable-next-line no-control-regex
  const line = raw.replace(/\x1b\[[0-9;]*m/g, "").replace(/^\[[^\]]*\] \[\w\] /, "");
  if (/^Opened a server on port \d+\.$/.test(line)) state.ready = true;
  if (line === "Shutting down server.") state.quitting = true;
  const joined = /^(.+) has connected\. \[([^\]]+)\]$/.exec(line);
  if (joined) state.names.set(joined[2], joined[1]);
  const left = /^.+ has disconnected\. \[([^\]]+)\]/.exec(line);
  if (left) state.names.delete(left[1]);
}

export const mindustry: HostedGame = {
  id: "mindustry",
  label: "Mindustry",
  presets: ["survival", "sandbox", "pvp"],
  defaultPreset: "survival",
  presetFixed: true,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: null, protocol: "both" },
  routerPorts: ({ port }) => [
    { protocol: "TCP", from: port! },
    { protocol: "UDP", from: port! },
  ],
  commands: true,
  downloadMb: 80,
  neededBytes: 1024 ** 3,
  roomyMemoryMb: 5_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (_name, preset, others) => ({
    preset,
    port: await freePort(6567, 1, others, async (port) => (await isTcpFree(port)) && (await isUdpFree(port))),
  }),
  assertConfig: () => undefined,
  launch: async (entry) => {
    const dir = app.dir();
    const java = javaRelease(JAVA);
    if (!dir || !java) throw new GameError("A Mindustry szervere nincs letöltve.");
    const save = saveDir(entry);
    await fsp.mkdir(save, { recursive: true });
    return {
      command: java,
      args: [
        "-Xmx1024M",
        "-Dfile.encoding=UTF-8",
        "-Dstdout.encoding=UTF-8",
        "--enable-native-access=ALL-UNNAMED",
        "-jar",
        path.join(dir, ASSET),
        firstCommands(entry.name, entry.hosted!, newestSlot(savesDir(save))),
      ],
      cwd: save,
      env: {},
    };
  },
  read: readLine,
  stopsWhileLoading: false,
  worldFile: /^config[\\/]saves[\\/].+\.msav$/,
  askToStop: async (_pid, type) => {
    type(`save ${SLOT}`);
    // The one is carried out by the game, the other by the console: in turn.
    await new Promise((r) => setTimeout(r, 2_000));
    type("exit");
  },
  saveNow: async (entry, type) => {
    const file = path.join(savesDir(saveDir(entry)), `${SLOT}.msav`);
    const written = () => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs;
    const before = written();
    type(`save ${SLOT}`);
    for (let i = 0; i < 40 && written() === before; i++) await new Promise((r) => setTimeout(r, 250));
    await new Promise((r) => setTimeout(r, 1_000));
  },
};
