import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import archiver from "archiver";
import { env } from "../config/env";
import { resolveSafePath } from "../files/safe-path";
import { isServerRunning, sendCommand } from "./process-manager";
import { extractZip, isReadable } from "../files/zip";
import { hostedGame } from "../games/index";
import { GameError, saveDir, type HostedGame } from "../games/game";
import { restoreWorld } from "../games/game-files";
import type { BackupInfo, ServerEntry } from "../types";
import { endSleep } from "./sleep";


// Keep disk usage bounded on what's often a small VM - see the deployment's
// disk-space history. Oldest backups beyond this count are pruned whenever
// a new one is made.
const MAX_BACKUPS_PER_SERVER = 5;

export function backupsDir(entry: ServerEntry): string {
  return path.join(env.dataDir, "backups", entry.id);
}

function backupFilename(): string {
  return `backup-${new Date().toISOString().replace(/[:.]/g, "-")}.zip`;
}

export async function listBackups(entry: ServerEntry): Promise<BackupInfo[]> {
  const dir = backupsDir(entry);
  if (!fs.existsSync(dir)) return [];
  const names = await fsp.readdir(dir);
  const infos = await Promise.all(
    names
      .filter((n) => n.endsWith(".zip"))
      .map(async (name) => {
        const stat = await fsp.stat(path.join(dir, name));
        return { filename: name, size: stat.size, createdAt: stat.mtime.toISOString() };
      })
  );
  return infos.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * The other games write their world out now and then, or only on closing, and a
 * copy made before the first time would be one of nothing.
 */
async function assertWorldSaved(entry: ServerEntry, game: HostedGame): Promise<void> {
  const files = await fsp.readdir(saveDir(entry), { recursive: true }).catch(() => [] as string[]);
  if (files.some((file) => game.worldFile.test(file))) return;
  throw new GameError(
    game.notSavedYet ??
      "A világ még nincs elmentve, ezért nincs mit lemásolni. Állítsd le a szervert, az elmenti, és utána készíts másolatot."
  );
}

export async function createBackup(entry: ServerEntry): Promise<BackupInfo> {
  const game = hostedGame(entry.game);
  if (game?.noBackup) throw new GameError(game.noBackup);
  const dir = backupsDir(entry);
  await fsp.mkdir(dir, { recursive: true });

  const running = await isServerRunning(entry);
  // Pause world saving for a consistent snapshot rather than zipping files
  // mid-write - this goes through the console like any other command, no
  // RCON needed. The other games write a new file and then swap it in, so what
  // is there is always complete.
  const pausable = running && entry.game === "minecraft";
  if (running && game?.savesOnClose) {
    throw new GameError(
      `A ${game.label} biztosan csak leállításkor ment el mindent, ezért futás közben hiányos másolat készülne. Állítsd le a szervert, és utána készíts másolatot.`
    );
  }
  if (running) {
    await game
      ?.saveNow?.(entry, (command) => void sendCommand(entry, command).catch(() => undefined))
      .catch(() => undefined);
  }
  if (game) await assertWorldSaved(entry, game);
  if (pausable) await sendCommand(entry, "save-off").catch(() => undefined);

  const filename = backupFilename();
  const fullPath = path.join(dir, filename);
  const skipped: string[] = [];

  try {
    await new Promise<void>((resolve, reject) => {
      const output = fs.createWriteStream(fullPath);
      const archive = archiver("zip", { zlib: { level: 9 } });
      output.on("close", resolve);
      archive.on("error", reject);
      output.on("error", reject);
      archive.pipe(output);
      const hosted = entry.game !== "minecraft";
      const source = hosted ? saveDir(entry) : entry.folder;
      archive.directory(source, hosted ? "save" : false, (item) => {
        const file = path.join(source, item.name);
        // Belongs to the running process and means nothing in a copy.
        if (path.basename(item.name) === "session.lock") return false;
        if (item.stats?.isDirectory() || isReadable(file)) return item;
        skipped.push(item.name);
        return false;
      });
      void archive.finalize();
    });
  } finally {
    if (pausable) {
      await sendCommand(entry, "save-on").catch(() => undefined);
      await sendCommand(entry, "save-all").catch(() => undefined);
    }
  }

  const existing = await listBackups(entry);
  const excess = existing.slice(MAX_BACKUPS_PER_SERVER);
  for (const old of excess) {
    await fsp.rm(path.join(dir, old.filename), { force: true });
  }

  const stat = await fsp.stat(fullPath);
  return { filename, size: stat.size, createdAt: stat.mtime.toISOString(), skipped };
}

export function resolveBackupPath(entry: ServerEntry, filename: string): string {
  return resolveSafePath(backupsDir(entry), filename);
}

export async function restoreBackup(entry: ServerEntry, filename: string): Promise<void> {
  if (await isServerRunning(entry)) {
    throw new Error("Stop the server before restoring a backup");
  }
  const zipPath = resolveBackupPath(entry, filename);
  if (!fs.existsSync(zipPath)) {
    throw new Error("Backup not found");
  }
  await endSleep(entry.id);
  if (entry.game !== "minecraft") await restoreWorld(entry, zipPath);
  else await extractZip(zipPath, entry.folder);
}

export async function deleteBackup(entry: ServerEntry, filename: string): Promise<void> {
  const zipPath = resolveBackupPath(entry, filename);
  await fsp.rm(zipPath, { force: true });
}
