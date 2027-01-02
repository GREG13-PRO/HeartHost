import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { extractZip } from "../files/zip";
import { downloadFile, fetchJson } from "../servers/http-download";
import type { ReportProgress } from "../servers/install-progress";
import { assertSha256 } from "../servers/java-runtime";
import { asciiName, assertSimplePassword, GameError, newPassword, onWindows, saveDir, type GameState, type HostedGame } from "./game";
import { freePort, isUdpFree, withStaging } from "./game-files";
import { versionedApp } from "./versioned-app";
import type { HostedConfig, ServerEntry } from "../types";

/**
 * Running a Luanti server, on Windows. It used to be called Minetest.
 *
 * Luanti itself is only an engine, from its makers' releases on GitHub. What is
 * played in it is a package of its own: here Mineclonia, a free game much like
 * Minecraft, from Luanti's own collection. Both come with a sha256.
 *
 * It reads no console, and pressing Ctrl+C does not reach it. So every world is
 * given a few lines of Lua, which close the server when a certain file appears.
 */

const RELEASE_URL = "https://api.github.com/repos/luanti-org/luanti/releases/latest";
const GAME = "mineclonia";
const GAME_RELEASES_URL = `https://content.luanti.org/api/packages/ryvnf/${GAME}/releases/`;
const EXE = path.join("bin", "luanti.exe");
const MAX_PLAYERS = 16;
/** What the Lua below looks for, inside the world. */
const STOP_FILE = "hearthost-stop";

interface Package {
  url: string;
  sha256: string;
}

/** The newest version and its digest. The address is made here. */
export function newestEngine(answer: unknown): (Package & { version: string }) | null {
  const { tag_name, assets } = (answer ?? {}) as { tag_name?: unknown; assets?: { name?: unknown; digest?: unknown }[] };
  const version = String(tag_name ?? "");
  if (!/^\d+(?:\.\d+)+$/.test(version) || !Array.isArray(assets)) return null;
  const name = `luanti-${version}-win64.zip`;
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(String(assets.find((asset) => asset.name === name)?.digest ?? ""))?.[1];
  return sha256 ? { version, sha256, url: `https://github.com/luanti-org/luanti/releases/download/${version}/${name}` } : null;
}

/** The newest release of the game, which its collection lists first. */
export function newestGame(answer: unknown): (Package & { id: string }) | null {
  const release = (Array.isArray(answer) ? answer[0] : null) as { id?: unknown; url?: unknown; sha256?: unknown } | null;
  const id = String(release?.id ?? "");
  const url = String(release?.url ?? "");
  const sha256 = String(release?.sha256 ?? "");
  if (!/^\d+$/.test(id) || !/^[0-9a-f]{64}$/i.test(sha256)) return null;
  return /^https:\/\/(?:cdn\.)?content\.luanti\.org\/uploads\/\w+\.zip$/.test(url) ? { id, url, sha256 } : null;
}

/** Unpacks a checked download, and gives back the one folder it has inside. */
async function unpack({ url, sha256 }: Package, staging: string, report?: ReportProgress): Promise<string> {
  const zip = path.join(staging, "package.zip");
  await downloadFile(url, zip, { onProgress: (received, total) => report?.("server", received, total) });
  await assertSha256(zip, sha256);
  const unpacked = path.join(staging, "unpacked");
  await extractZip(zip, unpacked);
  const [only, ...others] = await fsp.readdir(unpacked);
  return only && others.length === 0 ? path.join(unpacked, only) : unpacked;
}

const gameDir = () => path.join(app.dir() ?? "", "games", GAME);

/** Brings the game up to date, beside the engine that is there. */
async function ensureGame(report?: ReportProgress): Promise<void> {
  const note = path.join(gameDir(), "hearthost-release.txt");
  const newest = newestGame(await fetchJson(GAME_RELEASES_URL));
  if (!newest) throw new GameError("Nem található ellenőrizhető Luanti-szerver a készítők oldalán.");
  if ((await fsp.readFile(note, "utf-8").catch(() => "")) === newest.id) return;
  await withStaging(async (staging) => {
    const fresh = await unpack(newest, staging, report);
    if (!fs.existsSync(path.join(fresh, "game.conf"))) throw new GameError("A letöltött csomagban nincs benne a Luanti szervere.");
    await fsp.writeFile(path.join(fresh, path.basename(note)), newest.id, "utf-8");
    await fsp.mkdir(path.dirname(gameDir()), { recursive: true });
    const old = path.join(staging, "old");
    const moved = fs.existsSync(gameDir());
    if (moved) await fsp.rename(gameDir(), old);
    await fsp.rename(fresh, gameDir()).catch(async (err) => {
      if (moved) await fsp.rename(old, gameDir());
      throw err;
    });
  });
}

const app = versionedApp({
  folder: "luanti",
  label: "Luanti",
  exe: EXE,
  newest: async () => {
    const newest = newestEngine(await fetchJson(RELEASE_URL));
    return (
      newest && {
        version: newest.version,
        fetch: async (target, staging, report) => {
          const from = await unpack(newest, staging, report);
          for (const name of await fsp.readdir(from)) await fsp.rename(path.join(from, name), path.join(target, name));
        },
      }
    );
  },
  alongside: ensureGame,
  complete: () => fs.existsSync(path.join(gameDir(), "game.conf")),
});

const logFile = (entry: ServerEntry) => path.join(entry.folder, "luanti.log");

/** Its settings. A name that is new here has to come in with the password. */
export const settingsOf = (name: string, config: HostedConfig): string =>
  [
    `server_name = ${asciiName(name)}`,
    "server_announce = false",
    "bind_address = 0.0.0.0",
    "ipv6_server = false",
    `default_password = ${config.password}`,
    `max_users = ${MAX_PLAYERS}`,
    `creative_mode = ${config.preset === "creative"}`,
    `enable_damage = ${config.preset !== "creative"}`,
    "",
  ].join("\n");

const WATCHER = `-- Written by Hearthost at every start: closes the server when it is asked to.
local asked = core.get_worldpath() .. "/${STOP_FILE}"
local function look()
  local file = io.open(asked, "r")
  if file then
    file:close()
    os.remove(asked)
    core.request_shutdown()
    return
  end
  core.after(0.5, look)
end
core.after(0, look)
`;

/** "2027-01-02 18:01:00: ACTION[Main]: …" */
export function readLine(state: GameState, line: string): void {
  const action = /^[\d-]+ [\d:]+: ACTION\[(?:Main|Server)\]: (.*)$/.exec(line)?.[1];
  if (!action) return;
  if (/^Server for gameid=.* listening on /.test(action)) state.ready = true;
  if (action === "Server: Shutting down") state.quitting = true;
  const joined = /^([\w-]+) \[[^\]]*\] joins game\. /.exec(action);
  if (joined) state.names.set(joined[1], joined[1]);
  const left = /^([\w-]+) (?:leaves game|times out)\. /.exec(action);
  if (left) state.names.delete(left[1]);
}

export const luanti: HostedGame = {
  id: "luanti",
  label: "Luanti",
  presets: ["survival", "creative"],
  defaultPreset: "survival",
  // The world remembers what it was made with.
  presetFixed: true,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  tunnel: { type: null, protocol: "udp" },
  routerPorts: ({ port }) => [{ protocol: "UDP", from: port! }],
  commands: false,
  downloadMb: 47,
  neededBytes: 1024 ** 3,
  roomyMemoryMb: 5_000,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (name, preset, others) => ({
    preset,
    port: await freePort(30000, 1, others, isUdpFree),
    password: newPassword(name),
  }),
  assertConfig: (_name, config) => assertSimplePassword(config.password),
  launch: async (entry) => {
    const dir = app.dir();
    if (!dir) throw new GameError("A Luanti szervere nincs letöltve.");
    const world = saveDir(entry);
    const mod = path.join(world, "worldmods", "hearthost");
    const settings = path.join(entry.folder, "luanti.conf");
    await fsp.mkdir(mod, { recursive: true });
    await fsp.writeFile(path.join(mod, "mod.conf"), "name = hearthost\n", "utf-8");
    await fsp.writeFile(path.join(mod, "init.lua"), WATCHER, "utf-8");
    await fsp.writeFile(settings, settingsOf(entry.name, entry.hosted!), "utf-8");
    // It would stop at once for the one, and go on writing into the other.
    await fsp.rm(path.join(world, STOP_FILE), { force: true });
    await fsp.rm(logFile(entry), { force: true });
    return {
      command: path.join(dir, EXE),
      args: [
        "--server",
        "--quiet",
        ...["--color", "never"],
        ...["--config", settings],
        ...["--world", world],
        ...["--gameid", GAME],
        ...["--port", String(entry.hosted!.port)],
        ...["--logfile", logFile(entry)],
      ],
      cwd: path.join(dir, "bin"),
      env: {},
    };
  },
  logFile,
  read: readLine,
  stopsWhileLoading: true,
  worldFile: /^map\.sqlite$/,
  askToStop: async (_pid, _type, entry) => fsp.writeFile(path.join(saveDir(entry), STOP_FILE), ""),
  // It writes what changed every five seconds anyway.
  saveNow: () => new Promise((r) => setTimeout(r, 6_000)),
};
