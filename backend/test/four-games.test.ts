// First: gives this file a data folder of its own, before anything reads where it is.
import "./own-data";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { readLine as readBarotrauma, settingsOf, withSavePath } from "../src/games/barotrauma";
import { emptyState } from "../src/games/game";
import { newestEngine, newestGame, readLine as readLuanti, settingsOf as luantiSettings } from "../src/games/luanti";
import { firstCommands, newestRelease, newestSlot, readLine as readMindustry } from "../src/games/mindustry";
import { launchArguments, necesse, readLine as readNecesse } from "../src/games/necesse";
import { newestDotnet, newestServer, readLine as readVintage, readSettings, withSettings } from "../src/games/vintage-story";
import { findTunnel, type Tunnel, type TunnelTarget } from "../src/servers/tunnel";
import type { HostedConfig } from "../src/types";

const config: HostedConfig = { preset: "normal", port: 7000, queryPort: 7001, password: "titok123" };
const HASH = "a".repeat(64);

test("Mindustry is only taken with a digest, and starts or continues a game", () => {
  const release = { tag_name: "v160.9", assets: [{ name: "server-release.jar", digest: `sha256:${HASH}` }] };
  assert.equal(newestRelease(release)?.url, "https://github.com/Anuken/Mindustry/releases/download/v160.9/server-release.jar");
  assert.equal(newestRelease({ ...release, tag_name: "../x" }), null);
  assert.equal(newestRelease({ tag_name: "v1", assets: [{ name: "server-release.jar" }] }), null);
  assert.equal(newestRelease({ message: "rate limit" }), null);

  // A comma would begin a command of its own.
  const fresh = firstCommands("Este, exit [red]", { ...config, preset: "survival" }, null);
  assert.deepEqual(fresh.split(","), [
    "config name Este  exit  red",
    "config port 7000",
    "config autosave true",
    "config autoPause true",
    "playerlimit 16",
    "host",
  ]);
  assert.match(firstCommands("A", { ...config, preset: "pvp" }, null), /,host (Veins|Glacier|Passage) pvp$/);
  assert.match(firstCommands("A", config, "auto_1"), /,load auto_1$/);

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "hh-slots-"));
  try {
    assert.equal(newestSlot(folder), null);
    for (const [name, text, time] of [["hearthost", "x", 1], ["auto_a", "x", 2], ["empty", "", 3], ["b;c", "x", 4]] as const) {
      fs.writeFileSync(path.join(folder, `${name}.msav`), text);
      fs.utimesSync(path.join(folder, `${name}.msav`), time, time);
    }
    assert.equal(newestSlot(folder), "auto_a");
  } finally {
    fs.rmSync(folder, { recursive: true });
  }
});

test("Mindustry says who comes and goes", () => {
  const state = emptyState();
  const says = (text: string) => readMindustry(state, `\x1b[90m[12-30-2026 14:38:17] \x1b[34m[I]\x1b[0m ${text}\x1b[0m`);
  says("Opened a server on port 6567.");
  assert.equal(state.ready, true);
  says("Kis Pista has connected. [AbC=]");
  says("<Zed: x has connected. [no]>");
  assert.deepEqual([...state.names.values()], ["Kis Pista"]);
  says("Kis Pista has disconnected. [AbC=] (closed)");
  assert.equal(state.names.size, 0);
});

test("Necesse counts who is in, and its password stays out of the log", () => {
  const args = launchArguments("D:\\save", config);
  assert.equal(args[args.indexOf("-datadir") + 1], "D:\\save");
  const state = emptyState();
  const says = (text: string) => `\x1b[39m[2026-12-30 14:45:52] ${text}`;
  const started = says('Started server using port 14159 with 10 slots on world "world.zip" with password "titok123", game version 1.4.1.');
  readNecesse(state, started);
  assert.equal(state.ready, true);
  assert.equal(necesse.isNoise!(started), true);
  readNecesse(state, says('Client "123" connected on slot 1/10.'));
  readNecesse(state, says('Client "124" connected on slot 2/10.'));
  assert.equal(state.players, 2);
  readNecesse(state, says('Player 123 ("Pista") disconnected with message: Quit'));
  assert.equal(state.players, 1);
  readNecesse(state, says("Suggesting garbage collection due to empty server..."));
  assert.equal(state.players, 0);
});

test("Barotrauma's files hold what they should", () => {
  const settings = settingsOf('A "b" <c> & d', config);
  assert.match(settings, / {2}ServerName="A b &lt;c&gt; &amp; d"/);
  assert.match(settings, / {2}password="titok123"/);
  assert.match(settings, /BanAfterWrongPassword="False"/);

  const own = '<config\n  language="English"\n  savepath=""\n  maxautosaves="8" />';
  assert.equal(withSavePath(own, "C:\\Gergő $&"), own.replace('""', () => '"C:\\Gergő $&amp;"'));
  assert.match(withSavePath("<config language='x' />", "D:\\a"), /^<config savepath="D:\\a" language/);
  assert.match(withSavePath("", "D:\\a"), /\n<config savepath="D:\\a" \/>\n$/);

  const state = emptyState();
  readBarotrauma(state, "  Server started");
  assert.equal(state.ready, true);
  readBarotrauma(state, "  Pista has joined the server.");
  readBarotrauma(state, "  Mari: Zed has joined the server.");
  assert.deepEqual([...state.names.values()], ["Pista"]);
  readBarotrauma(state, "  Pista has disconnected.");
  assert.equal(state.names.size, 0);
});

test("Vintage Story and its .NET are found by their makers' lists", () => {
  const server = (version: string) => ({ windowsserver: { filename: `vs_server_win-x64_${version}.zip`, md5: "b".repeat(32) } });
  const list = { "1.9.14": server("1.9.14"), "1.22.8": server("1.22.8"), "1.23.0-rc.1": server("1.23.0-rc.1"), "1.24.0": { windows: {} } };
  assert.equal(newestServer(list)?.url, "https://cdn.vintagestory.at/gamefiles/stable/vs_server_win-x64_1.22.8.zip");
  assert.equal(newestServer({ "1.0.0": { windowsserver: { filename: "../x.zip", md5: "b".repeat(32) } } }), null);
  assert.equal(newestServer(null), null);

  const file = { name: "dotnet-runtime-win-x64.zip", url: "https://builds.dotnet.microsoft.com/a.zip", hash: "c".repeat(128) };
  const releases = [{ runtime: { version: "10.0.16", files: [file] } }];
  assert.equal(newestDotnet({ "latest-runtime": "10.0.16", releases })?.url, file.url);
  assert.equal(newestDotnet({ "latest-runtime": "10.0.17", releases }), null);
});

test("Vintage Story keeps its other settings, and lets in who has the password", () => {
  const first = JSON.parse(withSettings({ Roles: [] }, "Este", "D:\\save", config));
  assert.equal(first.Password, "titok123");
  assert.equal(first.WhitelistMode, 1);
  const changed = { ...first, AllowPvP: false, WorldConfig: { ...first.WorldConfig, Seed: "7" } };
  const again = JSON.parse(withSettings(readSettings("\uFEFF" + JSON.stringify(changed))!, "Este", "E:\\new", config));
  assert.equal(readSettings("{}"), null);
  assert.equal(readSettings(""), null);
  assert.equal(again.AllowPvP, false);
  assert.equal(again.WorldConfig.Seed, "7");
  assert.equal(again.WorldConfig.SaveFileLocation, path.join("E:\\new", "Saves", "default.vcdbs"));

  const state = emptyState();
  const says = (text: string) => readVintage(state, `30.12.2026 14:48:49 [Server ${text}`);
  says("Event] Dedicated Server now running on Port 42420 and all ips!");
  assert.equal(state.ready, true);
  says("Event] Tyron [::ffff:127.0.0.1]:52412 joins.");
  says("Chat] 0 | Zed: x y joins.");
  assert.deepEqual([...state.names.values()], ["Tyron"]);
  says("Event] Player Tyron left.");
  assert.equal(state.names.size, 0);
});

test("a tunnel for a plain port is not mistaken for another kind", () => {
  const tunnel = (port_type: string, tunnel_type: string | null = null) =>
    ({ port_type, tunnel_type, agent_config: { fields: [{ name: "local_port", value: "7000" }] } }) as unknown as Tunnel;
  const target = (protocol: "tcp" | "both") => ({ type: null, protocol, port: 7000, name: "x", label: "X" }) as TunnelTarget;
  assert.equal(findTunnel([tunnel("tcp"), tunnel("udp")], target("both")), undefined);
  assert.equal(findTunnel([tunnel("tcp"), tunnel("both")], target("both"))?.port_type, "both");
  assert.equal(findTunnel([tunnel("udp"), tunnel("tcp")], target("tcp"))?.port_type, "tcp");
});

test("Luanti and its game are only taken with a digest", () => {
  const release = { tag_name: "5.18.1", assets: [{ name: "luanti-5.18.1-win64.zip", digest: `sha256:${HASH}` }] };
  assert.equal(newestEngine(release)?.url, "https://github.com/luanti-org/luanti/releases/download/5.18.1/luanti-5.18.1-win64.zip");
  assert.equal(newestEngine({ ...release, tag_name: "../x" }), null);
  assert.equal(newestEngine({ tag_name: "5.18.1", assets: [{ name: "luanti-5.18.1-win64.zip" }] }), null);
  assert.equal(newestEngine({ message: "rate limit" }), null);

  const game = { id: 40325, url: "https://cdn.content.luanti.org/uploads/16b7948d54.zip", sha256: HASH };
  assert.equal(newestGame([game, {}])?.id, "40325");
  assert.equal(newestGame([{ ...game, url: "https://example.org/uploads/a.zip" }]), null);
  assert.equal(newestGame([{ ...game, sha256: undefined }]), null);
  assert.equal(newestGame({}), null);
});

test("Luanti is told who may come in, and says who did", () => {
  const settings = luantiSettings("Őrség\nname = x", { ...config, preset: "creative" });
  assert.match(settings, /^server_name = Orsegname = x\n/);
  assert.match(settings, /\ndefault_password = titok123\n/);
  assert.match(settings, /\ncreative_mode = true\nenable_damage = false\n/);

  const state = emptyState();
  const says = (text: string) => readLuanti(state, `2027-01-02 18:01:00: ${text}`);
  says("ACTION[Main]: World at [C:\\a]");
  assert.equal(state.ready, false);
  says('ACTION[Main]: Server for gameid="mineclonia" listening on 0.0.0.0:30000.');
  assert.equal(state.ready, true);
  says("ACTION[Server]: Mari [127.0.0.1] joins game. List of players: Mari");
  says("ACTION[Server]: Pista [127.0.0.1] joins game. List of players: Mari Pista");
  says("ACTION[Server]: CHAT: <Mari> Pista leaves game. ");
  assert.deepEqual([...state.names.values()], ["Mari", "Pista"]);
  says("ACTION[Server]: Mari leaves game. List of players: Pista");
  says("ACTION[Server]: Pista times out. List of players: ");
  assert.equal(state.names.size, 0);
  says("ACTION[Main]: Server: Shutting down");
  assert.equal(state.quitting, true);
});
