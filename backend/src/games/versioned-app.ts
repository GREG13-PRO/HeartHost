import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { ReportProgress } from "../servers/install-progress";
import { GameError } from "./game";
import { gamesDir, withStaging } from "./game-files";

/**
 * Dedicated servers that their makers offer as a download of their own.
 *
 * Every version has a folder, and a file beside them says which one arrived
 * whole. One that is in use stays where it is until the next update.
 */

const VERSION_RE = /^v?\d+(?:\.\d+)*$/;

interface Source {
  /** Its folder beside the other games. */
  folder: string;
  label: string;
  /** The program itself, inside a version's folder. */
  exe: string;
  /** What to fetch now, or null when it could not be found out. */
  newest(): Promise<{ version: string; fetch(target: string, staging: string, report?: ReportProgress): Promise<void> } | null>;
  /** Anything else it cannot run without. */
  alongside?(report?: ReportProgress): Promise<void>;
  /** Whether that is there. */
  complete?(): boolean;
}

export interface VersionedApp {
  /** Null until there is one. */
  dir(): string | null;
  installed(): boolean;
  update(report?: ReportProgress): Promise<void>;
}

export function versionedApp(source: Source): VersionedApp {
  const { folder, label, exe } = source;
  const home = () => path.join(gamesDir(), folder);
  const currentFile = () => path.join(home(), "current.txt");

  function current(): string | null {
    try {
      const version = fs.readFileSync(currentFile(), "utf-8").trim();
      return VERSION_RE.test(version) && fs.existsSync(path.join(home(), version, exe)) ? version : null;
    } catch {
      return null;
    }
  }
  const dir = () => {
    const version = current();
    return version && path.join(home(), version);
  };
  const installed = () => current() !== null && (source.complete?.() ?? true);

  async function bringUpToDate(report?: ReportProgress): Promise<void> {
    const newest = await source.newest();
    if (!newest || !VERSION_RE.test(newest.version)) {
      throw new GameError(`Nem található ellenőrizhető ${label}-szerver a készítők oldalán.`);
    }
    const old = current();
    if (newest.version !== old) {
      await withStaging(async (staging) => {
        const unpacked = path.join(staging, "server");
        await fsp.mkdir(unpacked);
        await newest.fetch(unpacked, staging, report);
        if (!fs.existsSync(path.join(unpacked, exe))) {
          throw new GameError(`A letöltött csomagban nincs benne a ${label} szervere.`);
        }
        const target = path.join(home(), newest.version);
        await fsp.mkdir(home(), { recursive: true });
        await fsp.rm(target, { recursive: true, force: true });
        await fsp.rename(unpacked, target);
        await fsp.writeFile(currentFile(), newest.version, "utf-8");
        // Moving one that is in use fails as a whole, so nothing is half deleted.
        if (old) await fsp.rename(path.join(home(), old), path.join(staging, "old")).catch(() => undefined);
      });
    }
    await source.alongside?.(report);
  }

  let updating: Promise<void> | null = null;
  /** When it cannot be done, what is there is good enough. */
  function update(report?: ReportProgress): Promise<void> {
    updating ??= (async () => {
      report?.("server");
      try {
        await bringUpToDate(report);
      } catch (err) {
        if (!installed()) {
          if (err instanceof GameError) throw err;
          console.error(`[${folder}] Download failed:`, err);
          throw new GameError(`A ${label} szerverét nem sikerült letölteni. Ellenőrizd az internetet, és próbáld újra.`);
        }
        console.error(`[${folder}] Update failed, starting with what is installed:`, err);
      }
    })().finally(() => {
      updating = null;
    });
    return updating;
  }

  return { dir, installed, update };
}
