import fs from "node:fs";
import path from "node:path";
import { processTable, type ProcessRow } from "../servers/host-info";
import { pressCtrlC } from "./ctrl-c";
import { GameError, onWindows, type HostedGame } from "./game";
import type { HostedGameId } from "../types";

/**
 * Farming Simulator servers, on Windows: 17, 19, 22 and 25.
 *
 * These come with the game and need a copy of their own, so nothing is fetched
 * here: the person points to where it is installed. What gets started is the
 * makers' "dedicatedServer.exe", a web page on which the farm is set up,
 * started and stopped. Its settings file is only read: it usually lies under
 * Program Files, and it is not ours.
 */

const EXE = "dedicatedServer.exe";

export interface Panel {
  port: number;
  username: string | null;
  passphrase: string | null;
}

const unescape = (text: string) =>
  text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Where the page is and how to sign in the first time, out of dedicatedServer.xml. */
export function readPanel(xml: string): Panel {
  const text = xml.replace(/<!--[\s\S]*?-->/g, "");
  const port = Number(/<webserver\b[^>]*\bport="(\d{1,5})"/i.exec(text)?.[1]);
  const admin = /<initial_admin\b[^>]*>([\s\S]*?)<\/initial_admin>/i.exec(text)?.[1] ?? "";
  const value = (tag: string) => {
    const found = new RegExp(`<${tag}>([^<]*)</${tag}>`, "i").exec(admin)?.[1].trim();
    return found ? unescape(found) : null;
  };
  return {
    port: port > 0 && port < 65536 ? port : 8080,
    username: value("username"),
    passphrase: value("passphrase") ?? value("password"),
  };
}

function panelIn(gameDir: string): Panel {
  try {
    return readPanel(fs.readFileSync(path.join(gameDir, "dedicatedServer.xml"), "utf-8"));
  } catch {
    return { port: 8080, username: null, passphrase: null };
  }
}

/** The folders Steam keeps games in, out of its own list of them. */
export function steamLibraries(vdf: string): string[] {
  return [...vdf.matchAll(/"path"\s+"([^"]+)"/g)].map((match) => match[1].replace(/\\\\/g, "\\"));
}

function places(year: number): string[] {
  const names = [`Farming Simulator ${year}`, `Farming Simulator ${year % 100}`];
  const programs = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles].filter(
    (folder): folder is string => Boolean(folder)
  );
  const steam = programs.flatMap((folder) => {
    try {
      return steamLibraries(fs.readFileSync(path.join(folder, "Steam", "steamapps", "libraryfolders.vdf"), "utf-8"));
    } catch {
      return [];
    }
  });
  return [...programs, ...steam.map((library) => path.join(library, "steamapps", "common"))].flatMap((folder) =>
    names.map((name) => path.join(folder, name))
  );
}

const hasServer = (folder: string) => fs.existsSync(path.join(folder, EXE));

/** Whether the farm itself runs under the page: closing that would lose it. */
export function farmRuns(rows: Pick<ProcessRow, "pid" | "ppid" | "name">[], pid: number): boolean {
  const under = new Set([pid]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const row of rows) {
      if (under.has(row.ppid) && !under.has(row.pid)) {
        under.add(row.pid);
        grown = true;
      }
    }
  }
  return rows.some((row) => row.pid !== pid && under.has(row.pid) && /^FarmingSimulator/i.test(row.name));
}

function farming(id: HostedGameId, year: number): HostedGame {
  const label = `Farming Simulator ${year % 100}`;
  return {
    id,
    label,
    presets: ["normal"],
    defaultPreset: "normal",
    presetFixed: false,
    maxPlayers: 16,
    joinBy: "address",
    // playit.gg only takes TCP for money, so there is no address from there.
    routerPorts: () => [
      { protocol: "TCP", from: 10823 },
      { protocol: "UDP", from: 10823 },
    ],
    commands: false,
    downloadMb: 0,
    neededBytes: 0,
    minimumMemoryMb: 8_000,
    roomyMemoryMb: 16_000,
    untested: true,
    // Each of them wants the same port for its page.
    oneAtATime: "farming",
    ownCopy: { find: () => places(year).find(hasServer) ?? null },

    supported: onWindows,
    installed: () => true,
    update: async () => undefined,
    newConfig: async (_name, preset, _others, gameDir) => {
      const folder = gameDir ? path.resolve(gameDir) : "";
      if (!folder || !hasServer(folder)) {
        throw new GameError(`Ebben a mappában nincs ${EXE}. Azt a mappát add meg, ahová a ${label} telepítve van.`);
      }
      return { preset, gameDir: folder };
    },
    assertConfig: () => undefined,
    launch: (entry) => {
      const folder = entry.hosted!.gameDir ?? "";
      if (!hasServer(folder)) throw new GameError(`A ${label} már nincs itt: ${folder}`);
      return { command: path.join(folder, EXE), args: [], cwd: folder, env: {} };
    },
    read: () => undefined,
    // Any answer will do, a request to sign in included.
    probe: async (entry, state) => {
      await fetch(`http://127.0.0.1:${panelIn(entry.hosted!.gameDir ?? "").port}/`, {
        redirect: "manual",
        signal: AbortSignal.timeout(5_000),
      });
      state.ready = true;
    },
    panel: (entry) => panelIn(entry.hosted!.gameDir ?? ""),
    stopsWhileLoading: true,
    // The farm is kept by the game itself, among the documents.
    worldFile: /(?!)/,
    noBackup: "A farm mentéseit maga a játék kezeli, ezért itt nem készíthető róluk másolat. A játék webes felületén találod őket.",
    cannotStop: async (pid) =>
      farmRuns(await processTable(), pid)
        ? "A farm még fut. Előbb a Farming Simulator webes felületén mentsd el és állítsd le, utána itt is leállíthatod."
        : null,
    askToStop: (pid) => pressCtrlC(pid),
  };
}

export const farming17 = farming("farming-17", 2017);
export const farming19 = farming("farming-19", 2019);
export const farming22 = farming("farming-22", 2022);
export const farming25 = farming("farming-25", 2025);
