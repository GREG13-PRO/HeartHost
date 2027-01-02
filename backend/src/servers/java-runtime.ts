import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { env } from "../config/env";
import { extractZip } from "../files/zip";
import { downloadFile, fetchJson, type DownloadProgress } from "./http-download";
import type { ServerInstallType } from "../types";

/**
 * The Java a server needs, fetched so nobody has to know Java exists.
 *
 * A Windows machine has no `java` command, and the version matters: Minecraft
 * 1.20.4 wants 17, 1.21 wants 21, 26 wants 25. Asking a first-time user to sort
 * that out is where most of them stop.
 *
 * It comes from Eclipse Temurin's own API, is checked against the sha256 that
 * API publishes, and lands in this program's data folder. Nothing is installed
 * into Windows, so it needs no administrator and leaves nothing behind.
 *
 * Only on Windows. Elsewhere the dashboard keeps using the `java` it always
 * has, which whoever set that machine up chose.
 */

export class JavaRuntimeError extends Error {}

/** The releases Temurin keeps publishing. Anything else is rounded up to one. */
const LTS = [8, 11, 17, 21, 25];

export function roundUpToLts(major: number): number {
  return LTS.find((version) => version >= major) ?? major;
}

/**
 * The Minecraft version inside a NeoForge one.
 *
 * NeoForge numbers follow the game: 21.1.5 is for 1.21.1, 21.0.3 for 1.21, and
 * from 26 on the year comes first there too (26.1.2.7 is for 26.1.2).
 */
export function minecraftVersionOfNeoForge(version: string): string {
  const [major, minor, patch] = version.split(".").map((part) => Number.parseInt(part, 10) || 0);
  if (major >= 26) return patch ? `${major}.${minor}.${patch}` : `${major}.${minor}`;
  return minor ? `1.${major}.${minor}` : `1.${major}`;
}

/** Used only when nobody can be asked: the rules as they stood in 2026. */
export function javaForMinecraftOffline(version: string): number {
  const [major, minor = 0, patch = 0] = version.split(".").map((p) => Number.parseInt(p, 10) || 0);
  if (major >= 26) return 25;
  if (minor >= 21 || (minor === 20 && patch >= 5)) return 21;
  if (minor >= 17) return 17;
  return 8;
}

async function javaForMinecraft(version: string): Promise<number> {
  try {
    const manifest = await fetchJson<{ versions: { id: string; url: string }[] }>(
      "https://launchermeta.mojang.com/mc/game/version_manifest_v2.json"
    );
    const entry = manifest.versions.find((v) => v.id === version);
    if (entry) {
      const meta = await fetchJson<{ javaVersion?: { majorVersion?: number } }>(entry.url);
      return meta.javaVersion?.majorVersion ?? 8;
    }
  } catch {
    // The rules below are right for every version that exists today.
  }
  return javaForMinecraftOffline(version);
}

/** Which Java this kind of server needs, as a release that can be downloaded. */
export async function requiredJava(type: ServerInstallType, version: string): Promise<number> {
  // A proxy follows no Minecraft version, and the newest Java runs them all.
  if (type === "bungeecord" || type === "velocity") return LTS[LTS.length - 1];
  const minecraft = type === "neoforge" ? minecraftVersionOfNeoForge(version) : version;
  return roundUpToLts(await javaForMinecraft(minecraft));
}

function runtimesDir(): string {
  return path.join(env.dataDir, "runtimes");
}

export function javaHome(major: number): string {
  return path.join(runtimesDir(), `java-${major}`);
}

function javaBinary(home: string): string {
  return path.join(home, "bin", "java.exe");
}

export async function sha256File(file: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Deletes the file rather than leaving something unverified lying around. */
export async function assertSha256(file: string, expected: string): Promise<void> {
  const actual = await sha256File(file);
  if (!/^[0-9a-f]{64}$/i.test(expected) || actual !== expected.toLowerCase()) {
    await fsp.rm(file, { force: true });
    throw new JavaRuntimeError(
      "A letöltött Java ellenőrzőösszege nem egyezik. A fájl törölve, próbáld újra."
    );
  }
}

interface TemurinAsset {
  binary: { package: { link: string; checksum: string; size: number } };
}

const installing = new Map<number, Promise<string>>();

/** Where that release is, if it is here. */
export function javaRelease(major: number): string | null {
  const java = javaBinary(javaHome(major));
  return fs.existsSync(java) ? java : null;
}

async function install(major: number, onProgress?: DownloadProgress): Promise<string> {
  const home = javaHome(major);
  if (fs.existsSync(javaBinary(home))) return javaBinary(home);

  const assets = await fetchJson<TemurinAsset[]>(
    `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?os=windows&architecture=x64&image_type=jre`
  );
  const pkg = assets[0]?.binary.package;
  if (!pkg) throw new JavaRuntimeError(`Nem érhető el Java ${major} ehhez a géphez.`);

  await fsp.mkdir(runtimesDir(), { recursive: true });
  const staging = await fsp.mkdtemp(path.join(runtimesDir(), "download-"));
  try {
    const archive = path.join(staging, "java.zip");
    await downloadFile(pkg.link, archive, { onProgress });
    await assertSha256(archive, pkg.checksum);

    const unpacked = path.join(staging, "unpacked");
    await extractZip(archive, unpacked);
    // The archive holds one folder named after the exact release.
    const [inner] = await fsp.readdir(unpacked);
    if (!inner || !fs.existsSync(javaBinary(path.join(unpacked, inner)))) {
      throw new JavaRuntimeError("A letöltött Java csomag hiányos.");
    }
    // Moved into place last, so a half-finished download can never be mistaken
    // for an installed one.
    await fsp.rm(home, { recursive: true, force: true });
    await fsp.rename(path.join(unpacked, inner), home);
  } finally {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
  }
  return javaBinary(home);
}

/**
 * Path of a Java good enough for this server, or null to use the system's.
 */
export async function ensureJava(
  type: ServerInstallType,
  version: string,
  onProgress?: DownloadProgress
): Promise<string | null> {
  if (process.platform !== "win32") return null;
  return ensureJavaRelease(await requiredJava(type, version), onProgress);
}

/** The same for a known release, for a game that is not Minecraft. */
export async function ensureJavaRelease(major: number, onProgress?: DownloadProgress): Promise<string> {
  let running = installing.get(major);
  if (!running) {
    running = install(major, onProgress).finally(() => installing.delete(major));
    installing.set(major, running);
  }
  return running;
}

// ------------------------------------------------------------ start scripts

/** The console is read as UTF-8, and Java would otherwise write in the system's
 *  own code page, which turns every accented letter into a question mark. What is
 *  typed into it goes the same way, and has a setting of its own. */
export const UTF8_FLAGS =
  "-Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 -Dstdin.encoding=UTF-8";

/** The last of these came later, so servers made before it get it added. */
export const withTypedAsUtf8 = (text: string): string =>
  text.includes("-Dstdin.encoding=") ? text : text.replace(/(-Dstderr\.encoding=UTF-8)(\r?\n| )/, (_, flag, gap) => `${flag}${gap}-Dstdin.encoding=UTF-8${gap}`);

export async function readTypedAsUtf8(folder: string, startScript: string): Promise<void> {
  for (const name of [startScript, "user_jvm_args.txt"]) {
    const file = path.join(folder, name);
    try {
      const before = await fsp.readFile(file, "utf-8");
      const after = withTypedAsUtf8(before);
      if (after !== before) await fsp.writeFile(file, after, "utf-8");
    } catch {
      // Not there, or not ours to change: it starts as it did before.
    }
  }
}

/**
 * How much memory a server may take, and that it gives back what it does not use.
 *
 * Java holds on to memory it once had. Told to look at it now and then, and to
 * keep less in reserve, an empty Paper server took 550 MB instead of 810, and
 * started as fast. The look only happens when nothing else made it clean up, so
 * a busy server does not notice. Compact headers came with Java 25; an older one
 * would refuse to start over an option it does not know, unless told not to.
 */
export const memoryFlags = (memoryMb: number): string[] => [
  `-Xmx${memoryMb}M`,
  "-XX:+IgnoreUnrecognizedVMOptions",
  "-XX:G1PeriodicGCInterval=30000",
  "-XX:MinHeapFreeRatio=10",
  "-XX:MaxHeapFreeRatio=25",
  "-XX:+UseStringDeduplication",
  "-XX:+UseCompactObjectHeaders",
];

/**
 * The lines of a start.bat that find Java.
 *
 * Relative to the script where possible: a path with an accented user name in
 * it is read in whatever code page cmd happens to be in, and a relative one has
 * no user name. Falls back to a `java` on the PATH, so a folder moved to
 * another machine still has a chance of starting.
 */
export function windowsJavaPreamble(folder: string, java: string): string[] {
  const relative = path.win32.relative(folder, java);
  const location = path.win32.isAbsolute(relative) ? java : `%~dp0${relative}`;
  return [
    "@echo off",
    "chcp 65001 >nul",
    `set "JAVA_EXE=${path.win32.isAbsolute(relative) ? location.replace(/%/g, "%%") : location}"`,
    'if not exist "%JAVA_EXE%" set "JAVA_EXE=java"',
  ];
}

const COMMAND = '"%JAVA_EXE%"';

/** Splits a start.bat written by this program into its preamble and its command. */
export function splitManagedScript(script: string): { preamble: string; command: string } | null {
  const lines = script.replace(/\r\n/g, "\n").trimEnd().split("\n");
  const command = lines.pop() ?? "";
  if (!command.startsWith(`${COMMAND} `) || !lines.some((l) => l.startsWith('set "JAVA_EXE='))) {
    return null;
  }
  return { preamble: lines.join("\n"), command };
}

export function managedJavaCommand(args: string): string {
  return `${COMMAND} ${args}`;
}
