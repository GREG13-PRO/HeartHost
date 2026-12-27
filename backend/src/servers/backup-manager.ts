import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import archiver from "archiver";
import { env } from "../config/env";
import { resolveSafePath } from "../files/safe-path";
import { isServerRunning, sendCommand } from "./process-manager";
import { extractZip, isReadable } from "../files/zip";
import { restoreValheimWorld, saveDir } from "../games/valheim";
import type { BackupInfo, ServerEntry } from "../types";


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

export async function createBackup(entry: ServerEntry): Promise<BackupInfo> {
  const dir = backupsDir(entry);
  await fsp.mkdir(dir, { recursive: true });

  const running = await isServerRunning(entry);
  // Pause world saving for a consistent snapshot rather than zipping files
  // mid-write - this goes through the console like any other command, no
  // RCON needed. Valheim takes no commands and needs none: each save goes into
  // new files, and the one before stays complete until they are.
  const pausable = running && entry.game === "minecraft";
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
      const valheim = entry.game === "valheim";
      const source = valheim ? saveDir(entry) : entry.folder;
      archive.directory(source, valheim ? "save" : false, (item) => {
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
  if (entry.game === "valheim") await restoreValheimWorld(entry, zipPath);
  else await extractZip(zipPath, entry.folder);
}

export async function deleteBackup(entry: ServerEntry, filename: string): Promise<void> {
  const zipPath = resolveBackupPath(entry, filename);
  await fsp.rm(zipPath, { force: true });
}
