// First: gives this file a data folder of its own, before anything reads where it is.
import "./own-data";
import assert from "node:assert/strict";
import dgram from "node:dgram";
import net from "node:net";
import { test } from "node:test";

import { launchArguments as abioticArguments, readLine as readAbiotic } from "../src/games/abiotic-factor";
import { launchArguments as avorionArguments, readPlayers as readAvorion } from "../src/games/avorion";
import { settingsOf as enshroudedSettings } from "../src/games/enshrouded";
import { emptyState } from "../src/games/game";
import { withIni } from "../src/games/ini";
import { heapFor, javaArguments } from "../src/games/project-zomboid";
import { settingsOf as sonsSettings } from "../src/games/sons-of-the-forest";
import { inHiddenConsole } from "../src/games/hidden-console";
import { launchArguments as sourceArguments, readStatus, settingsOf as sourceSettings } from "../src/games/source-engine";
import { steamQuery } from "../src/games/steam-query";
import { settingsOf as forestSettings } from "../src/games/the-forest";
import { readLine as readVRising, settingsOf as vRisingSettings } from "../src/games/v-rising";
import { readLine as readWreckfest, withSettings as wreckfestSettings } from "../src/games/wreckfest";
import type { HostedConfig } from "../src/types";

const config: HostedConfig = {
  preset: "normal",
  port: 27015,
  queryPort: 27016,
  filePort: 9700,
  controlPort: 27315,
  password: "titok123",
  adminPassword: "admin456",
};
const NAME = 'Pénteki "este"; quit';

test("an ini file is changed under its own heading only", () => {
  const original = "[Game]\r\npassword=x\r\n[Administration]\r\npassword=\r\nname=A\r\n[Meta]\r\npassword=y\r\n";
  const changed = withIni(original, "Administration", { password: "titok123", pausable: "false" });
  assert.equal(changed, "[Game]\npassword=x\n[Administration]\npausable=false\npassword=titok123\nname=A\n[Meta]\npassword=y\n");
  assert.equal(withIni(changed, "Administration", { password: "titok123" }), changed);
  assert.equal(withIni("", "Administration", { password: "a" }), "[Administration]\npassword=a\n");
  assert.equal(withIni("A=1\nPassword=\n", null, { Password: "b", Port: "2" }), "Port=2\nA=1\nPassword=b\n");
});

test("nothing somebody typed is among the arguments of a Source server", () => {
  const args = sourceArguments({ mod: "cstrike", map: "de_dust2", maxPlayers: 16 }, "hh-0a1b.cfg", 27015);
  assert.match(args.join(" "), /^[-+\w. ]+ \+exec hh-0a1b\.cfg \+map de_dust2$/);
  assert.ok(sourceArguments({ mod: "hl2mp", map: "a", maxPlayers: 2, forgetsName: true }, "b.cfg", 1).includes("+servercfgfile"));
  // Neither can it end its own line in the settings.
  assert.match(sourceSettings(NAME, config), /^hostname "Penteki este; quit"\nsv_password "titok123"\nrcon_password "admin456"\n/);
});

test("the Source engine's status is read", () => {
  const state = emptyState();
  readStatus(
    state,
    'hostname: x\nplayers : 2 humans, 1 bots (16 max)\n\n# userid name uniqueid connected ping loss state\n' +
      '#      2 "Kis "Pista"" [U:1:1234] 01:02 40 0 active\n#      3 "Mari" [U:1:99] 00:10 50 0 active\n#      4 "Zed" BOT active\n'
  );
  assert.equal(state.ready, true);
  assert.equal(state.players, 2);
  assert.deepEqual([...state.names.values()], ['Kis "Pista"', "Mari"]);
  assert.throws(() => readStatus(emptyState(), "Unknown command"));
});

test("servers are asked the way Steam's own list does", async () => {
  const server = dgram.createSocket("udp4");
  const head = Buffer.from([255, 255, 255, 255]);
  const challenge = Buffer.from([1, 2, 3, 4]);
  const robots = 1;
  server.on("message", (question, from) => {
    const reply = (...parts: Buffer[]) => server.send(Buffer.concat([head, ...parts]), from.port, from.address);
    if (!question.subarray(-4).equals(challenge)) return reply(Buffer.from("A"), challenge);
    if (question[4] === 0x54) {
      const info = Buffer.from("\x11Név\0map\0folder\0game\0", "utf-8");
      return reply(Buffer.from("I"), info, Buffer.from([0, 0, 3, 8, robots]));
    }
    const rest = Buffer.alloc(8);
    reply(Buffer.from("D"), Buffer.from([2, 0]), Buffer.from("Pista\0"), rest, Buffer.from([1]), Buffer.from("\0"), rest);
  });
  await new Promise<void>((resolve) => server.bind(0, "127.0.0.1", resolve));
  try {
    const state = emptyState();
    await steamQuery((server.address() as net.AddressInfo).port, state);
    assert.equal(state.ready, true);
    assert.equal(state.players, 2);
    // The other one has not got a name yet.
    assert.deepEqual([...state.names.values()], ["Pista"]);
  } finally {
    server.close();
  }
});

test("V Rising says who comes and goes", () => {
  const state = emptyState();
  readVRising(state, "[Server] Startup Completed - Disabling Scene Loading Systems now!");
  assert.equal(state.ready, true);
  const user = "NetEndPoint '{Steam 76561198000000001}' ('7') User '{Steam 76561198000000001}' '7656', approvedUserIndex: 0,";
  readVRising(state, `${user} Character: 'Drakula' connected as ID '0,1', Entity '1,1'.`);
  assert.deepEqual([...state.names.values()], ["Drakula"]);
  readVRising(state, "User '{Steam 76561198000000001}' disconnected. approvedUserIndex: 0 Reason: ConnectionClosedByUser");
  assert.equal(state.names.size, 0);
  assert.equal(vRisingSettings(NAME, { ...config, preset: "pvp" }).GameSettingsPreset, "StandardPvP");
});

test("Abiotic Factor says who comes and goes", () => {
  const state = emptyState();
  readAbiotic(state, "LogAbiotic: Display: CHAT LOG: Dr. Kis has entered the facility.");
  assert.deepEqual([...state.names.values()], ["Dr. Kis"]);
  readAbiotic(state, "LogAbiotic: Display: CHAT LOG: Dr. Kis has exited the facility.");
  assert.equal(state.names.size, 0);
  const args = abioticArguments(NAME, "0a1b2c3d-4e5f-6789-abcd-ef0123456789", config);
  assert.ok(args.includes("-SteamServerName=Penteki este; quit"));
  assert.ok(args.includes("-WorldSaveName=hh-0a1b2c3d4e5f"));
});

test("the others are told what they need", () => {
  const args = avorionArguments(NAME, "D:\\save", { ...config, port: 27000 });
  assert.equal(args[args.indexOf("--steam-master-port") + 1], "27021");
  // The password is not where other programs could read it.
  assert.ok(!args.includes(config.password!));
  const state = emptyState();
  readAvorion(state, "online players (3): a, b, c\n");
  assert.equal(state.players, 3);

  assert.equal(sonsSettings(NAME, { ...config, preset: "peaceful" }).GameMode, "Peaceful");
  assert.equal(enshroudedSettings(NAME, "D:\\x", config).userGroups[0].password, "titok123");
  const forest = forestSettings(NAME, "D:\\save", config);
  assert.match(forest, /^serverName Penteki este; quit\r$/m);
  assert.equal(forest.split("\r\n").filter((line) => line.startsWith("serverPassword ")).length, 1);
});

test("Project Zomboid gets the makers' switches with a sensible amount of memory", () => {
  const batch =
    'SET PZ_CLASSPATH=java/;java/projectzomboid.jar\r\n".\\jre64\\bin\\java.exe" -Dzomboid.steam=1 -XX:+UseZGC -Xms16g -Xmx16g ' +
    "-Djava.library.path=natives/ -cp %PZ_CLASSPATH% zombie.network.GameServer -statistic 0 %1 %2\r\nPAUSE\r\n";
  assert.deepEqual(javaArguments(batch, 3000), [
    "-Xms512m",
    "-Xmx3000m",
    "-Dzomboid.steam=1",
    "-XX:+UseZGC",
    "-Djava.library.path=natives/",
    "-cp",
    "java/;java/projectzomboid.jar",
    "zombie.network.GameServer",
  ]);
  assert.throws(() => javaArguments("PAUSE", 3000));
  assert.equal(heapFor(8 * 1024 ** 3), 3277);
  assert.equal(heapFor(64 * 1024 ** 3), 8192);
});

test("Wreckfest keeps its example and changes tracks", () => {
  const example = "# Set\r\nserver_name=\r\npassword=wreckfest\r\nlaps=3\r\n#el_add=gravel\r\n#admin_steam_ids=1\r\n";
  const changed = wreckfestSettings(example, NAME, config, "hh-1.log");
  assert.match(changed, /^server_name=Penteki este; quit$/m);
  assert.match(changed, /^password=titok123$/m);
  assert.match(changed, /^el_add=gravel$/m);
  assert.match(changed, /^#admin_steam_ids=1$/m);
  assert.match(changed, /^log=hh-1\.log$/m);

  const state = emptyState();
  readWreckfest(state, "18:18:26 Starting server...");
  assert.equal(state.ready, false);
  for (const line of ["- *Robot has joined.", "- Anna has joined.", "- Béla K has joined.", "- Anna has quit (ping timeout).", "Server connected."])
    readWreckfest(state, `18:18:31 ${line}`);
  assert.equal(state.ready, true);
  assert.deepEqual([...state.names.values()], ["Béla K"]);
});
