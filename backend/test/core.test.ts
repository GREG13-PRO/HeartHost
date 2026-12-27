import assert from "node:assert/strict";
import { readProblem } from "../src/servers/start-problem";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import archiver from "archiver";

import { extractZip, readZipText } from "../src/files/zip";
import {
  assertSha256,
  javaForMinecraftOffline,
  minecraftVersionOfNeoForge,
  roundUpToLts,
  splitManagedScript,
  windowsJavaPreamble,
} from "../src/servers/java-runtime";
import { parseHelperRows, parseNetstat } from "../src/servers/host-info";
import { suggestedMemoryMb } from "../src/servers/install-defaults";
import { installProgress, trackInstall } from "../src/servers/install-progress";
import { identify, pickAssets } from "../src/app-dist/app-dist";
import {
  assertPassword,
  bytesToWrite,
  launchArguments,
  manifestComplete,
  newPassword,
  steamAccepts,
} from "../src/games/valheim";
import { emptyState, readLine, valheimPlayers, watchValheim } from "../src/games/valheim-state";
import { desktopLinkActive, isDesktopToken, setDesktopToken } from "../src/auth/desktop-link";

let dir = "";
before(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), "hearthost-test-"));
});
after(() => fsp.rm(dir, { recursive: true, force: true }));

async function makeZip(name: string, files: Record<string, string>): Promise<string> {
  const target = path.join(dir, name);
  const archive = archiver("zip");
  const output = fs.createWriteStream(target);
  const closed = new Promise((resolve) => output.on("close", resolve));
  archive.pipe(output);
  for (const [file, content] of Object.entries(files)) archive.append(content, { name: file });
  await archive.finalize();
  await closed;
  return target;
}

test("a zip comes back out as it went in, over what was there", async () => {
  const zip = await makeZip("ok.zip", { "world/level.dat": "új", "server.properties": "motd=árvíz" });
  const out = path.join(dir, "out");
  await fsp.mkdir(path.join(out, "world"), { recursive: true });
  await fsp.writeFile(path.join(out, "world/level.dat"), "a much longer old file");
  await extractZip(zip, out);
  assert.equal(await fsp.readFile(path.join(out, "world/level.dat"), "utf-8"), "új");
  assert.equal(await readZipText(zip, "server.properties"), "motd=árvíz");
  assert.equal(await readZipText(zip, "missing.yml"), null);
});

test("a zip cannot write outside its folder", async () => {
  // archiver cleans such names, so a same-length one is swapped in afterwards.
  const zip = await makeZip("evil.zip", { "xx/evil.txt": "x" });
  const bytes = await fsp.readFile(zip);
  await fsp.writeFile(zip, Buffer.from(bytes.toString("latin1").replaceAll("xx/evil.txt", "../evil.txt"), "latin1"));
  await assert.rejects(extractZip(zip, path.join(dir, "jail")));
  assert.equal(fs.existsSync(path.join(dir, "evil.txt")), false);
});

test("each Minecraft version gets a Java it runs on", () => {
  assert.equal(javaForMinecraftOffline("1.16.5"), 8);
  assert.equal(javaForMinecraftOffline("1.20.4"), 17);
  assert.equal(javaForMinecraftOffline("1.20.5"), 21);
  assert.equal(javaForMinecraftOffline("1.21.11"), 21);
  assert.equal(javaForMinecraftOffline("26.1"), 25);
  assert.equal(roundUpToLts(16), 17);
  assert.equal(roundUpToLts(21), 21);
  assert.equal(minecraftVersionOfNeoForge("21.1.5"), "1.21.1");
  assert.equal(minecraftVersionOfNeoForge("21.0.3"), "1.21");
  assert.equal(minecraftVersionOfNeoForge("26.1.0.7"), "26.1");
  assert.equal(minecraftVersionOfNeoForge("26.1.2.7"), "26.1.2");
});

test("a download with the wrong checksum is deleted, not used", async () => {
  const file = path.join(dir, "java.zip");
  await fsp.writeFile(file, "java");
  await assertSha256(file, crypto.createHash("sha256").update("java").digest("hex"));
  await assert.rejects(assertSha256(file, "0".repeat(64)));
  assert.equal(fs.existsSync(file), false);
});

test("the start script finds Java without naming the user's folder", () => {
  const lines = windowsJavaPreamble(
    "C:\\Users\\Gergő\\Hearthost\\servers\\a",
    "C:\\Users\\Gergő\\Hearthost\\runtimes\\java-21\\bin\\java.exe"
  );
  assert.equal(lines[2], 'set "JAVA_EXE=%~dp0..\\..\\runtimes\\java-21\\bin\\java.exe"');
  const far = windowsJavaPreamble("D:\\s", "C:\\100%\\java.exe");
  assert.equal(far[2], 'set "JAVA_EXE=C:\\100%%\\java.exe"');

  const script = `${lines.join("\r\n")}\r\n"%JAVA_EXE%" -Xmx1G -jar server.jar\r\n`;
  const split = splitManagedScript(script);
  assert.equal(split?.command, '"%JAVA_EXE%" -Xmx1G -jar server.jar');
  assert.equal(splitManagedScript("java -jar server.jar"), null);
});

test("netstat is read the same in every language", () => {
  const sockets = parseNetstat(
    [
      "  Proto  Helyi cím              Idegen cím             Állapot",
      "  TCP    0.0.0.0:25565          0.0.0.0:0              FIGYELŐ         4242",
      "  TCP    192.168.1.5:25565      192.168.1.9:51000      LÉTREHOZVA      4242",
      "  TCP    [::]:25565             [::]:0                 LISTENING       4242",
      "  TCP    127.0.0.1:25565        127.0.0.1:51001        TIME_WAIT       0",
    ].join("\r\n")
  );
  assert.deepEqual(
    sockets.map((s) => [s.localAddress, s.state]),
    [
      ["0.0.0.0", "listening"],
      ["192.168.1.5", "established"],
      ["::", "listening"],
      ["127.0.0.1", "other"],
    ]
  );
});

test("process rows survive odd lines", () => {
  const rows = parseHelperRows("10|2|2048|300000|1700000000000|java.exe\r\n\r\n---\r\n");
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].pid, rows[0].rssKb, rows[0].cpuTicks], [10, 2, 3]);
});

test("a first server leaves memory for the game", () => {
  const gb = 1024 ** 3;
  assert.equal(suggestedMemoryMb(4 * gb), 1024);
  assert.equal(suggestedMemoryMb(7.8 * gb), 2048);
  assert.equal(suggestedMemoryMb(16 * gb), 4096);
  assert.equal(suggestedMemoryMb(64 * gb), 4096);
});

test("install progress is only kept while the install runs", () => {
  const tracked = trackInstall("abcdefgh-1");
  tracked.report("java", 5, 10);
  assert.deepEqual(installProgress("abcdefgh-1"), { phase: "java", receivedBytes: 5, totalBytes: 10 });
  tracked.done();
  assert.equal(installProgress("abcdefgh-1"), null);
  trackInstall("../x").report("java");
  assert.equal(installProgress("../x"), null);
});

test("installers are recognised under both names", () => {
  assert.deepEqual(identify("Hearthost.Setup.4.0.0.exe"), { platform: "windows", version: "4.0.0" });
  assert.deepEqual(identify("Hearthost-4.0.0-arm64.dmg"), { platform: "mac-arm64", version: "4.0.0" });
  assert.deepEqual(identify("Hearthost-4.0.0.dmg"), { platform: "mac-x64", version: "4.0.0" });
  assert.deepEqual(identify("hearthost-v4.0.0.apk"), { platform: "android", version: "4.0.0" });
  assert.deepEqual(identify("Minecraft.Dashboard.Setup.3.0.9.exe"), { platform: "windows", version: "3.0.9" });
  assert.deepEqual(identify("mc-dashboard-v3.0.9.apk"), { platform: "android", version: "3.0.9" });
  assert.equal(identify("Hearthost.Setup.4.0.0.exe.bat"), null);
  const names = ["Minecraft.Dashboard.Setup.4.0.0.exe", "Hearthost.Setup.4.0.0.exe", "mc-dashboard-v4.0.0.apk", "notes.txt"];
  assert.deepEqual(
    pickAssets(names.map((name) => ({ name }))).map((a) => a.name),
    ["Hearthost.Setup.4.0.0.exe", "mc-dashboard-v4.0.0.apk"]
  );
});

test("without the app there is no password-free way in", () => {
  assert.equal(desktopLinkActive(), false);
  assert.equal(isDesktopToken(""), false);
  assert.equal(isDesktopToken(undefined), false);
  setDesktopToken("short");
  assert.equal(desktopLinkActive(), false);
  const token = crypto.randomBytes(32).toString("hex");
  setDesktopToken(token);
  assert.equal(isDesktopToken(token), true);
  assert.equal(isDesktopToken(token.slice(0, -1)), false);
  assert.equal(isDesktopToken([token]), false);
});

test("a stopped server's log is turned into a reason", () => {
  assert.equal(readProblem(""), null);
  assert.equal(readProblem("[Server thread/INFO]: Stopping server\n"), null);
  assert.equal(readProblem("[WARN]: **** FAILED TO BIND TO PORT!\n[INFO]: Stopping server"), "port");
  assert.equal(readProblem("Error: Could not reserve enough space for 4194304KB object heap"), "memory");
  assert.equal(readProblem("Unable to initialise RCON on 0.0.0.0:25575\nStopping server"), null);
  assert.equal(readProblem("Exception in thread main"), "other");
});

test("a Valheim server is followed through its own log", () => {
  const state = emptyState();
  const say = (line: string) => readLine(state, `12/27/2026 14:23:05: ${line}`);
  say("Load world: world (world)");
  assert.equal(state.ready, false);
  say("Game server connected");
  assert.equal(state.ready, true);
  say('New session server "Teszt" that has join code , now 0 player(s)');
  assert.equal(state.joinCode, null);
  say('Session "Teszt" registered with join code 288698');
  say('Created new join code 818452 for session "Teszt"');
  say('Session "Teszt" with join code 818452 and IP 192.0.2.7:2456 is active with 3 player(s)');
  assert.deepEqual([state.joinCode, state.players, state.quitting], ["818452", 3, false]);
  say("Game - OnApplicationQuit");
  assert.equal(state.quitting, true);
});

test("a server's name cannot pass for what the server says", () => {
  const state = emptyState();
  readLine(state, '12/27/2026 14:23:05: Session "x" with join code 111111 and 9 player(s) "y" registered with join code 222222');
  assert.deepEqual([state.joinCode, state.players], ["222222", 0]);
  readLine(state, "12/27/2026 14:23:05: Got character ZDOID from Game server connected : 1:2");
  assert.equal(state.ready, false);
});

test("a log line cut in two is still one line", () => {
  const watched = watchValheim("v1");
  watched.output(Buffer.from("12/27/2026 14:23:02: Game server con"));
  assert.equal(valheimPlayers("v1"), undefined);
  watched.output(Buffer.from("nected\r\n"));
  assert.equal(valheimPlayers("v1")?.online, 0);
  watched.ended();
  assert.equal(valheimPlayers("v1"), undefined);
});

test("Valheim gets its settings, and a name cannot add one", () => {
  const args = launchArguments('-public "1"', "0ecdeb10-e8ee-4ebd-a394-9a31f8c2d1cd", "C:\\Őrség", {
    port: 2458,
    password: "titok7",
    preset: "hard",
  });
  const after = (key: string) => args[args.indexOf(key) + 1];
  assert.equal(after("-name"), "public 1");
  assert.equal(after("-port"), "2458");
  assert.equal(after("-preset"), "hard");
  assert.ok(after("-instanceid").length <= 12);
  assert.equal(args.filter((arg) => arg === "-public").length, 1);
  const normal = launchArguments("A", "b", "c", { port: 1, password: "titok7", preset: "normal" });
  assert.ok(!normal.includes("-preset"));
});

test("passwords the game would refuse are refused first", () => {
  assert.doesNotThrow(() => assertPassword(newPassword(), "Szerver"));
  for (const bad of ["rövid", "abcd", "van benne", 'idéz"ő', "-public", "szerv", 12345, undefined]) {
    assert.throws(() => assertPassword(bad, "Gergő Szervere"), String(bad));
  }
});

test("Steam's notes and its dislike of accents are understood", () => {
  assert.equal(manifestComplete('"StateFlags"\t\t"4"'), true);
  assert.equal(manifestComplete('"StateFlags"\t\t"6"'), true);
  assert.equal(manifestComplete('"StateFlags"\t\t"1026"'), false);
  assert.equal(manifestComplete(""), false);
  assert.equal(bytesToWrite('"BytesToStage"\t\t"2112876241"'), 2112876241);
  assert.equal(bytesToWrite(""), null);
  assert.equal(steamAccepts("C:\\Users\\Bela\\Hearthost"), true);
  assert.equal(steamAccepts("C:\\Users\\Gergő\\Hearthost"), false);
});

test("a Valheim server that could not sign in says so", () => {
  const log = "Failed to login server to PlayFab backend\nGame - OnApplicationQuit\n";
  assert.equal(readProblem(log), "online");
  assert.equal(readProblem("Game - OnApplicationQuit\n"), null);
});
