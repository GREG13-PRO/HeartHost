import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import yauzl, { type Entry, type ZipFile } from "yauzl";

/**
 * Reading zip files without the `unzip` command.
 *
 * Windows has no `unzip`, so restoring a backup, taking in a migration bundle
 * and reading a plugin's own name all failed there. This does the same work in
 * process, on every platform, with the entry sizes checked against what the
 * archive claims.
 */

const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

function open(zipPath: string): Promise<ZipFile> {
  return new Promise((resolve, reject) => {
    // yauzl refuses absolute names, drive letters and ".." by itself; the check
    // in extractZip is the second one, made against the real destination.
    yauzl.open(zipPath, { lazyEntries: true, autoClose: true }, (err, zip) =>
      err ? reject(err) : resolve(zip)
    );
  });
}

function openStream(zip: ZipFile, entry: Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => (err ? reject(err) : resolve(stream)));
  });
}

/** Walks the archive one entry at a time; the visitor returns true to stop. */
async function eachEntry(
  zipPath: string,
  visit: (zip: ZipFile, entry: Entry) => Promise<boolean | void>
): Promise<void> {
  const zip = await open(zipPath);
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on("error", reject);
      zip.on("end", () => resolve());
      zip.on("entry", (entry: Entry) => {
        visit(zip, entry).then((stop) => (stop ? resolve() : zip.readEntry()), reject);
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

/**
 * Whether a file can be put in an archive right now.
 *
 * A running server holds a few files locked: the world's session.lock always,
 * and the database of some plugins. On Windows such a file cannot even be read,
 * and one of them used to fail the whole backup. Elsewhere locks are advisory
 * and everything reads.
 */
export function isReadable(file: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, "r");
    if (fs.fstatSync(fd).isFile()) fs.readSync(fd, Buffer.alloc(1), 0, 1, 0);
    return true;
  } catch (err) {
    // A folder cannot be opened as a file on Windows, which says nothing bad.
    return (err as NodeJS.ErrnoException).code === "EISDIR";
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** Unpacks an archive into a folder, overwriting what is already there. */
export async function extractZip(zipPath: string, destination: string): Promise<void> {
  const root = path.resolve(destination);
  await fsp.mkdir(root, { recursive: true });

  await eachEntry(zipPath, async (zip, entry) => {
    const target = path.resolve(root, entry.fileName);
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new Error(`A csomag a célmappán kívülre írna: ${entry.fileName}`);
    }
    const mode = (entry.externalFileAttributes >>> 16) & 0xffff;
    // A link could point anywhere, and the next entry could be written through
    // it. Nothing this program archives needs one.
    if ((mode & S_IFMT) === S_IFLNK) return;

    if (/\/$/.test(entry.fileName)) {
      await fsp.mkdir(target, { recursive: true });
      return;
    }
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await pipeline(await openStream(zip, entry), fs.createWriteStream(target));
    if (process.platform !== "win32" && mode & 0o777) {
      await fsp.chmod(target, mode & 0o777).catch(() => undefined);
    }
  });
}

/** One text file out of an archive, or null when it is not in there. */
export async function readZipText(
  zipPath: string,
  name: string,
  maxBytes = 1024 * 1024
): Promise<string | null> {
  let found: string | null = null;
  await eachEntry(zipPath, async (zip, entry) => {
    if (entry.fileName !== name) return;
    if (entry.uncompressedSize > maxBytes) return true;
    const chunks: Buffer[] = [];
    for await (const chunk of await openStream(zip, entry)) chunks.push(chunk as Buffer);
    found = Buffer.concat(chunks).toString("utf-8");
    return true;
  });
  return found;
}
