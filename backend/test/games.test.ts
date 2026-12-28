// First: gives this file a data folder of its own, before anything reads where it is.
import { dataDir } from "./own-data";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { after, test } from "node:test";
import { WebSocketServer } from "ws";

import { arkAscended, arkEvolved, ascendedArguments, evolvedArguments } from "../src/games/ark";
import { farming25, farmRuns, readPanel, steamLibraries } from "../src/games/farming";
import { asciiName, assertSimplePassword, emptyState, portsText, type HostedGame } from "../src/games/game";
import { folderName, freePort, linkFolder } from "../src/games/game-files";
import { gamePlayers, gameState, HOSTED_GAMES } from "../src/games/index";
import { gameIcon, ICONS, imageType } from "../src/games/icons";
import { palworld, readPlayers as readPalworld, settingsOf, withSettings } from "../src/games/palworld";
import { launchArguments as rustArguments, rust } from "../src/games/rust";
import { propertiesOf, readPlayers as readSevenDays, sevenDays, withProperties } from "../src/games/seven-days";
import { launchArguments as teamspeakArguments, newestRelease, probe, teamspeak } from "../src/games/teamspeak";
import { askHttp } from "../src/games/remote";
import { CATALOG, gameSlug } from "../../frontend/src/lib/catalog";
import { createBackup } from "../src/servers/backup-manager";
import { followFile } from "../src/servers/process-direct";
import { consoleLogPath, isServerRunning, startServer, stopServer } from "../src/servers/process-manager";
import { serverRegistry, toPublicEntry } from "../src/servers/registry";
import { readProblem, startProblem } from "../src/servers/start-problem";
import {
  closeRouter,
  closeRouterOnShutdown,
  gatewayIn,
  isPublicAddress,
  locationOf,
  openRouter,
  portsOf,
  readGateway,
  resumeRouter,
  routerState,
} from "../src/servers/router-ports";
import { findTunnel, publicAddress, requestTunnel, tunnelRequests, wanted } from "../src/servers/tunnel";
import type { HostedConfig, ServerEntry } from "../src/types";

/**
 * The games whose servers have not been run here. What is checked is what can
 * be without them: that they are told what their makers' descriptions say, and
 * that the program gets on with something that answers the way they describe.
 */

after(() => fsp.rm(dataDir, { recursive: true, force: true, maxRetries: 5 }));

const config: HostedConfig = {
  preset: "pve",
  port: 7777,
  queryPort: 27015,
  filePort: 30033,
  controlPort: 27020,
  password: "titok123",
  adminPassword: "admin456",
  seed: 42,
};
const entryWith = (game: string, hosted: Partial<HostedConfig>, folder = dataDir) =>
  ({
    id: "0a1b2c3d-4e5f-6789-abcd-ef0123456789",
    game,
    name: "Árvíztűrő szerver",
    folder,
    rcon: {},
    hosted: { ...config, ...hosted },
  }) as unknown as ServerEntry;

/** Something listening on a port of its own, for as long as `work` takes. */
async function listening<T>(server: net.Server | http.Server, work: (port: number) => Promise<T>): Promise<T> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await work((server.address() as net.AddressInfo).port);
  } finally {
    server.close();
  }
}

test("every game is complete, and none shares its name with another", () => {
  assert.equal(new Set(HOSTED_GAMES.map((game) => game.id)).size, HOSTED_GAMES.length);
  for (const game of HOSTED_GAMES) {
    assert.ok(game.presets.includes(game.defaultPreset), game.id);
    if (game.joinBy === "address") assert.ok(game.tunnel || game.routerPorts, game.id);
    // Each has to be able to say when it is ready: on its own, or when asked.
    if (game.untested) assert.ok(game.probe ?? game.logFile, game.id);
  }
});

test("names and passwords cannot add a setting", () => {
  assert.equal(asciiName("Árvíztűrő  szerver"), "Arvizturo szerver");
  assert.equal(asciiName("Дом"), "Hearthost");
  assertSimplePassword("abc123");
  for (const bad of ["a?b=c", "abc", "a b c d", "ékezet", 'x")evil', undefined]) {
    assert.throws(() => assertSimplePassword(bad), String(bad));
  }
  const [address] = evolvedArguments("A?ServerPassword=x", "id", config);
  assert.equal(address.split("?").filter((part) => part.startsWith("ServerPassword=")).length, 1);
});

test("ARK is started the way its wiki describes", () => {
  const id = "0a1b2c3d-4e5f-6789-abcd-ef0123456789";
  assert.deepEqual(evolvedArguments("Dínók", id, config), [
    "TheIsland?listen?SessionName=Dinok?ServerPassword=titok123?RCONEnabled=True?RCONPort=27020?serverPVE=True" +
      "?AltSaveDirectoryName=hh-0a1b2c3d4e5f?Port=7777?QueryPort=27015?MaxPlayers=10?ServerAdminPassword=admin456",
    "-NoBattlEye",
  ]);
  const [address, ...rest] = ascendedArguments("Dínók", id, { ...config, preset: "pvp" });
  assert.match(address, /^TheIsland_WP\?listen\?.*serverPVE=False.*\?ServerAdminPassword=admin456$/);
  assert.doesNotMatch(address, /[?]Port=/);
  assert.deepEqual(rest, ["-port=7777", "-WinLiveMaxPlayers=10", "-NoBattlEye"]);
});

test("Palworld's settings are changed in place, and the rest are kept", () => {
  const original =
    "; note\n[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(Difficulty=None,ExpRate=1.000000,ServerPlayerMaxNum=32," +
    'ServerName="Default Palworld Server",ServerDescription="",AdminPassword="",ServerPassword="",PublicPort=8211,' +
    "RESTAPIEnabled=False,RESTAPIPort=8212,CrossplayPlatforms=(Steam,Xbox,PS5,Mac,Epic),DenyTechnologyList=)\n";
  const changed = withSettings(original, settingsOf('Mi, "szerverünk"', { ...config, controlPort: 8213 }));
  assert.match(changed, /ServerName="Mi, szerverunk",/);
  assert.match(changed, /,ServerPassword="titok123",/);
  assert.match(changed, /,AdminPassword="admin456",/);
  assert.match(changed, /RESTAPIEnabled=True,RESTAPIPort=8213,CrossplayPlatforms=\(Steam,Xbox,PS5,Mac,Epic\)/);
  assert.match(changed, /Difficulty=None,ExpRate=1\.000000,ServerPlayerMaxNum=16,/);
  // A second time over its own result changes nothing.
  assert.equal(withSettings(changed, settingsOf('Mi, "szerverünk"', { ...config, controlPort: 8213 })), changed);
  assert.match(withSettings("", { RESTAPIEnabled: "True" }), /OptionSettings=\(RESTAPIEnabled=True\)/);
});

test("7 Days to Die's settings are set by name, commented-out ones too", () => {
  const original = `<?xml version="1.0"?>
<ServerSettings>
  <property name="ServerName" value="My Game Host" />  <!-- a note -->
  <property name="EACEnabled" value="true" />
  <!-- <property name="UserDataFolder" value="absolute path" /> -->
</ServerSettings>`;
  const changed = withProperties(original, propertiesOf('A & "B"', "C:\\Gépem\\save", { ...config, preset: "hard" }));
  assert.match(changed, /name="ServerName" value="A &amp; B"/);
  assert.match(changed, /name="UserDataFolder" value="C:\\Gépem\\save"/);
  assert.match(changed, /name="EACEnabled" value="true"/);
  assert.match(changed, /name="GameDifficulty" value="3"/);
  assert.equal(changed.split('name="UserDataFolder"').length, 2);
  assert.match(withProperties("", { TelnetEnabled: "true" }), /<ServerSettings>\s*<property name="TelnetEnabled"/);
});

test("Rust gets its settings one by one", () => {
  const args = rustArguments("+rcon.web 0", "0a1b2c3d-4e5f", "C:\\s\\rust.log", config);
  const after = (name: string) => args[args.indexOf(name) + 1];
  assert.equal(after("+server.hostname"), "rcon.web 0");
  assert.equal(after("+server.identity"), "hh-0a1b2c3d4e5f");
  assert.equal(after("+rcon.ip"), "127.0.0.1");
  assert.equal(after("-logfile"), "C:\\s\\rust.log");
  const state = emptyState();
  rust.read(state, "someone said: Server startup complete");
  assert.equal(state.ready, false);
  rust.read(state, "Server startup complete");
  assert.equal(state.ready, true);
});

test("only a TeamSpeak release with a digest is used, from the makers' address", () => {
  const digest = `sha256:${"a".repeat(64)}`;
  const asset = { name: "teamspeak6-server-win-x64.zip", digest };
  const found = newestRelease([
    { tag_name: "v6.0.0-beta16", assets: [{ name: "teamspeak6-server-linux-amd64.tar.xz", digest }] },
    { tag_name: "v6.0.0-beta15.2", assets: [{ name: asset.name }] },
    { tag_name: "v6.0.0-beta15.1", assets: [asset] },
  ])!;
  assert.equal(found.version, "v6.0.0-beta15.1");
  assert.equal(
    found.url,
    "https://github.com/teamspeak/teamspeak6-server/releases/download/v6.0.0-beta15.1/teamspeak6-server-win-x64.zip"
  );
  assert.equal(newestRelease([{ tag_name: "v1/../../other", assets: [asset] }]), null);
  assert.equal(newestRelease({ message: "rate limit" }), null);
  const args = teamspeakArguments("C:\\ts", entryWith("teamspeak", {}));
  assert.ok(args.includes("--query-http-ip=127.0.0.1") && args.includes("--query-http-allow-guest=0"));
});

test("Farming Simulator's page and folder are found, and a running farm is noticed", async () => {
  const xml = `<server><webserver port="8090"><initial_admin>
    <username>admin</username><passphrase>a&amp;b</passphrase></initial_admin></webserver></server>`;
  assert.deepEqual(readPanel(xml), { port: 8090, username: "admin", passphrase: "a&b" });
  assert.deepEqual(readPanel(""), { port: 8080, username: null, passphrase: null });
  assert.deepEqual(steamLibraries('"0" { "path"  "D:\\\\Játékok\\\\Steam" }'), ["D:\\Játékok\\Steam"]);

  const rows = [
    { pid: 10, ppid: 1, name: "dedicatedServer.exe" },
    { pid: 30, ppid: 20, name: "FarmingSimulator2025Game.exe" },
    { pid: 20, ppid: 10, name: "cmd.exe" },
    { pid: 40, ppid: 1, name: "FarmingSimulator2025Game.exe" },
  ];
  assert.equal(farmRuns(rows, 10), true);
  // The one somebody plays on the same computer is not the server's.
  assert.equal(farmRuns([rows[0], rows[2], rows[3]], 10), false);

  await assert.rejects(farming25.newConfig("x", "normal", [], dataDir), /nincs dedicatedServer\.exe/);
  await assert.rejects(createBackup(entryWith("farming-25", {})), /maga a játék kezeli/);
});

test("playit.gg is asked for what each game needs", () => {
  const body = (game: string, port: number) =>
    tunnelRequests(wanted(entryWith(game, { port }))!, "agent").map(([endpoint, sent]) => ({
      url: endpoint,
      ...(sent as Record<string, unknown>),
    }));
  const [pal] = body("palworld", 8211) as Record<string, any>[];
  assert.equal(pal.url, "/v1/tunnels/create");
  assert.deepEqual(pal.protocol, { type: "tunnel-type", details: "palworld" });
  assert.deepEqual(pal.origin.data.config.fields[1], { name: "local_port", value: "8211" });
  for (const game of ["rust", "teamspeak"]) {
    const [newer, older] = body(game, 9987) as Record<string, any>[];
    assert.equal(newer.protocol.type, "raw-ports");
    assert.equal(newer.protocol.details.port_type, "udp");
    assert.equal(older.tunnel_type, null);
    assert.equal(older.port_type, "udp");
  }
  // As it was before there were others.
  const [terraria] = body("terraria", 7777) as Record<string, any>[];
  assert.deepEqual(
    [terraria.url, terraria.name, terraria.tunnel_type, terraria.port_type],
    ["/tunnels/create", "terraria-7777", "terraria", "tcp"]
  );
  const [seven, sevenOld] = body("7-days-to-die", 26900) as Record<string, any>[];
  assert.deepEqual(seven.protocol, { type: "tunnel-type", details: "7days" });
  assert.equal(sevenOld.port_count, 4);
  assert.equal(wanted(entryWith("farming-25", {})), null);

  // Survival Evolved takes the port it is given, so none is named.
  const evolved = wanted(entryWith("ark-se", {}))!;
  const [asked, askedOld] = body("ark-se", 7777) as Record<string, any>[];
  assert.equal(asked.protocol.details.port_count, 3);
  assert.deepEqual(asked.origin.data.config.fields, [{ name: "local_ip", value: "127.0.0.1" }]);
  assert.equal(askedOld.origin.data.local_port, null);
  const adopted = evolved.adopt!({ ...config }, 50100);
  assert.deepEqual([adopted.port, adopted.queryPort, adopted.password], [50100, 50102, config.password]);
  assert.match(evolvedArguments("x", "0a1b2c3d-4e5f", adopted)[0], /Port=50100\?QueryPort=50102/);
});

test("a tunnel is told from the others by its port and protocol", async () => {
  const tunnel = (display_address: string, tunnel_type: string | null, port_type: string, port?: number) => ({
    display_address,
    tunnel_type,
    port_type,
    disabled_reason: null,
    agent_config: { fields: port ? [{ name: "local_port", value: String(port) }] : [] },
  });
  const all = [
    tunnel("a:1", "minecraft-java", "tcp"),
    tunnel("b:2", null, "tcp", 8211),
    tunnel("c:3", "palworld", "udp", 8211),
    tunnel("d:4", null, "udp", 9987),
  ];
  const found = (game: string, port: number) => findTunnel(all, wanted(entryWith(game, { port }))!)?.display_address;
  assert.equal(found("palworld", 8211), "c:3");
  assert.equal(found("teamspeak", 9987), "d:4");
  assert.equal(found("rust", 28015), undefined);
  assert.equal(found("terraria", 25565), undefined);

  const evolved = wanted(entryWith("ark-se", {}))!;
  const own = { ...tunnel("e:50100", null, "udp"), name: evolved.name };
  assert.equal(findTunnel([...all, { ...own, name: "ark-se-other" }, own], evolved), own);
  assert.equal(await publicAddress("e.ply.gg:50100", evolved, async () => "203.0.113.7"), "203.0.113.7:50102");

  const pal = wanted(entryWith("palworld", {}))!;
  assert.equal(await publicAddress("x.ply.gg:50123", pal, async () => "203.0.113.7"), "203.0.113.7:50123");
  assert.equal(await publicAddress("x.ply.gg:50123", pal, () => Promise.reject(new Error())), "x.ply.gg:50123");
  assert.equal(await publicAddress("x.ply.gg:50123", { ...pal, byIp: false }), "x.ply.gg:50123");
});

test("a request playit.gg does not understand is put the other way, a refusal is not", async () => {
  const real = globalThis.fetch;
  const target = wanted(entryWith("teamspeak", {}))!;
  const ask = async (...answers: unknown[]) => {
    const urls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      urls.push(new URL(url).pathname);
      return new Response(JSON.stringify(answers[urls.length - 1]));
    }) as typeof fetch;
    return { reason: await requestTunnel(target, "agent", "key"), urls };
  };
  try {
    const invalid = { status: "error", data: { type: "validation", message: "failed to parse body" } };
    const good = { status: "success", data: { id: "1" } };
    assert.deepEqual(await ask(good), { reason: null, urls: ["/v1/tunnels/create"] });
    assert.deepEqual(await ask(invalid, good), { reason: null, urls: ["/v1/tunnels/create", "/tunnels/create"] });
    const refused = await ask({ status: "fail", data: "RequiresPlayitPremium" }, good);
    assert.deepEqual(refused, { reason: "RequiresPlayitPremium", urls: ["/v1/tunnels/create"] });
    assert.match((await ask(invalid, invalid)).reason!, /parse body/);
  } finally {
    globalThis.fetch = real;
  }
});

const description = (control: string) => `<root><device><serviceList><service>
  <serviceType>urn:schemas-upnp-org:service:Layer3Forwarding:1</serviceType><controlURL>/l3f</controlURL></service></serviceList>
  <deviceList><device><serviceList><service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType>
  <controlURL>${control}</controlURL></service></serviceList></device></deviceList></device></root>`;

test("only a router inside the home is believed", () => {
  const reply = "HTTP/1.1 200 OK\r\nST: x\r\nLOCATION: http://192.168.1.1:5000/desc.xml\r\n\r\n";
  assert.equal(locationOf(reply, "192.168.1.1"), "http://192.168.1.1:5000/desc.xml");
  assert.equal(locationOf(reply, "192.168.1.66"), null);
  assert.equal(locationOf(reply.replace("192.168.1.1", "203.0.113.9"), "203.0.113.9"), null);
  assert.equal(locationOf("HTTP/1.1 200 OK\r\n\r\n", "192.168.1.1"), null);
  const at = "http://192.168.1.1:5000/desc.xml";
  assert.equal(gatewayIn(description("/ctl"), at)?.control, "http://192.168.1.1:5000/ctl");
  assert.equal(gatewayIn(description("http://203.0.113.9/ctl"), at), null);
  assert.equal(gatewayIn("<root/>", at), null);
  for (const own of ["10.0.0.1", "192.168.1.1", "172.20.0.1", "100.70.1.1", "0.0.0.0", ""]) assert.ok(!isPublicAddress(own), own);
  for (const open of ["203.0.113.7", "100.10.0.1", "172.32.0.1"]) assert.ok(isPublicAddress(open), open);
  const ranges = sevenDays.routerPorts!({ ...config, port: 26900 });
  assert.equal(portsText(ranges), "TCP 26900, UDP 26900–26903");
  assert.equal(portsOf(ranges).length, 5);
});

test("the router is asked for a game's ports, and gives them back", async () => {
  const open = new Map<string, string>();
  let external = "203.0.113.7";
  let permanentOnly = false;
  const leases: string[] = [];
  const router = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.url === "/desc.xml") return void response.end(description("/ctl"));
      const value = (tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(body)?.[1] ?? "";
      const key = `${value("NewProtocol")} ${value("NewExternalPort")}`;
      const fail = (code: number) => {
        response.statusCode = 500;
        response.end(`<UPnPError><errorCode>${code}</errorCode></UPnPError>`);
      };
      const action = /#(\w+)"/.exec(String(request.headers.soapaction))?.[1];
      if (action === "GetExternalIPAddress") return void response.end(`<NewExternalIPAddress>${external}</NewExternalIPAddress>`);
      if (action === "GetSpecificPortMappingEntry") {
        const client = open.get(key);
        return client ? void response.end(`<NewInternalClient>${client}</NewInternalClient>`) : fail(714);
      }
      if (action === "AddPortMapping") {
        if (permanentOnly && value("NewLeaseDuration") !== "0") return fail(725);
        leases.push(value("NewLeaseDuration"));
        assert.equal(value("NewInternalPort"), value("NewExternalPort"));
        open.set(key, value("NewInternalClient"));
        return void response.end("<ok/>");
      }
      if (action === "DeletePortMapping") return void (open.delete(key) ? response.end("<ok/>") : fail(714));
      fail(401);
    });
  });
  await listening(router, async (port) => {
    const find = () => readGateway(`http://127.0.0.1:${port}/desc.xml`);
    const entry = serverRegistry.createHosted("7-days-to-die", "Router", path.join(dataDir, "router"), { ...config, port: 26900 });
    const all = ["TCP 26900", "UDP 26900", "UDP 26901", "UDP 26902", "UDP 26903"];

    assert.deepEqual(await openRouter(entry, find), { open: true, address: "203.0.113.7", problem: null });
    assert.deepEqual([...open.keys()].sort(), all);
    assert.deepEqual([...new Set(open.values())], ["127.0.0.1"]);
    assert.ok(leases.every((lease) => Number(lease) > 0));

    // Closed with the program, opened again with it.
    await closeRouterOnShutdown();
    assert.equal(open.size, 0);
    await resumeRouter(find);
    assert.equal(open.size, 5);
    // What players are told goes with it; an address from elsewhere would stay.
    serverRegistry.setPublicAddress(entry.id, "203.0.113.7:26900");
    await closeRouter(entry.id);
    assert.equal(serverRegistry.get(entry.id)!.hosted!.publicAddress, undefined);
    assert.equal(open.size, 0);
    await resumeRouter(find);
    assert.equal(open.size, 0);

    permanentOnly = true;
    assert.equal((await openRouter(entry, find)).open, true);
    assert.equal(leases.at(-1), "0");
    await closeRouter(entry.id);

    // Somebody else's opening stays as it is, and nothing of ours is left behind.
    open.set("UDP 26902", "192.168.1.50");
    assert.equal((await openRouter(entry, find)).problem, "taken");
    assert.deepEqual([...open], [["UDP 26902", "192.168.1.50"]]);
    open.clear();

    external = "100.70.1.1";
    assert.equal((await openRouter(entry, find)).problem, "shared");
    assert.equal(open.size, 0);
    assert.equal((await openRouter(entry, async () => null)).problem, "none");
    assert.equal(routerState(entry.id).open, false);
    await closeRouterOnShutdown();
  });
});

test("ports already given to a server are not given out again", async () => {
  const others = [entryWith("ark-se", { port: 27020, queryPort: 27021, controlPort: 27022, filePort: undefined })];
  assert.equal(await freePort(27020, 1, others, async () => true), 27023);
});

test("a game's own folder leads to the server's, and nothing real is lost", async () => {
  const place = path.join(dataDir, "game", "Saved");
  const [one, two] = ["one", "two"].map((name) => path.join(dataDir, "links", name));
  await fsp.mkdir(place, { recursive: true });
  await fsp.writeFile(path.join(place, "old.sav"), "régi");
  await linkFolder(place, one);
  await fsp.writeFile(path.join(place, "world.sav"), "1");
  await linkFolder(place, two);
  await linkFolder(place, two);
  await fsp.writeFile(path.join(place, "world.sav"), "2");
  assert.equal(await fsp.readFile(path.join(one, "world.sav"), "utf-8"), "1");
  assert.equal(await fsp.readFile(path.join(two, "world.sav"), "utf-8"), "2");
  const aside = (await fsp.readdir(path.dirname(place))).find((name) => name.startsWith("Saved-"))!;
  assert.equal(await fsp.readFile(path.join(path.dirname(place), aside, "old.sav"), "utf-8"), "régi");
});

test("a log is followed from the moment it is there", async () => {
  const file = path.join(dataDir, "own.log");
  let seen = "";
  const lastRound = followFile(() => file, (chunk) => (seen += chunk), 20);
  await new Promise((resolve) => setTimeout(resolve, 50));
  await fsp.writeFile(file, "első\n");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(seen, "első\n");
  await fsp.appendFile(file, "utolsó\n");
  lastRound();
  assert.equal(seen, "első\nutolsó\n");
});

test("Rust is asked over its own kind of RCON", async () => {
  const heard: string[] = [];
  const server = http.createServer();
  const sockets = new WebSocketServer({ server });
  sockets.on("connection", (socket, request) => {
    if (request.url !== "/admin456") return socket.close();
    socket.on("message", (data) => {
      const { Identifier, Message } = JSON.parse(String(data));
      heard.push(Message);
      socket.send(JSON.stringify({ Identifier: 0, Message: "console noise" }));
      if (Message === "quit") return socket.terminate();
      const players = [{ SteamID: "7656", DisplayName: "Réka" }];
      socket.send(JSON.stringify({ Identifier, Message: Message === "playerlist" ? JSON.stringify(players) : "" }));
    });
  });
  await listening(server, async (port) => {
    const entry = entryWith("rust", { controlPort: port });
    const state = emptyState();
    await rust.probe!(entry, state);
    // Still making its map: nobody can be in, so nobody is asked about.
    assert.deepEqual(heard, []);
    state.ready = true;
    await rust.probe!(entry, state);
    assert.deepEqual([...state.names.values()], ["Réka"]);
    await rust.askToStop(1, () => undefined, entry, state);
    assert.deepEqual(heard, ["playerlist", "server.save", "quit"]);
    assert.equal(state.quitting, true);
  });
});

/** Speaks as much Source RCON as it takes: sign in, then answer. */
function sourceRconServer(password: string, answer: (command: string) => string): net.Server {
  return net.createServer((socket) => {
    let rest = Buffer.alloc(0);
    const send = (id: number, type: number, text: string) => {
      const body = Buffer.from(`${text}\0\0`, "utf-8");
      const head = Buffer.alloc(12);
      head.writeInt32LE(body.length + 8, 0);
      head.writeInt32LE(id, 4);
      head.writeInt32LE(type, 8);
      socket.write(Buffer.concat([head, body]));
    };
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => {
      rest = Buffer.concat([rest, chunk]);
      while (rest.length >= 4 && rest.length >= rest.readInt32LE(0) + 4) {
        const size = rest.readInt32LE(0);
        const [id, type] = [rest.readInt32LE(4), rest.readInt32LE(8)];
        const text = rest.toString("latin1", 12, size + 2);
        rest = rest.subarray(size + 4);
        if (type === 3) send(text === password ? id : -1, 2, "");
        else send(id, 0, answer(text));
      }
    });
  });
}

test("ARK is asked over RCON, and saved before it is closed", async () => {
  const heard: string[] = [];
  const server = sourceRconServer("admin456", (command) => {
    heard.push(command);
    return command === "ListPlayers" ? "\n0. Réka, a kovács, 0002abcdef0123456789abcdef012345 \n" : "World Saved \n";
  });
  await listening(server, async (port) => {
    for (const game of [arkEvolved, arkAscended]) {
      heard.length = 0;
      const entry = entryWith(game.id, { controlPort: port });
      const state = emptyState();
      await game.probe!(entry, state);
      assert.equal(state.ready, true);
      assert.deepEqual([...state.names.values()], ["Réka, a kovács"]);
      await game.askToStop(1, () => undefined, entry, state);
      assert.deepEqual(heard, ["ListPlayers", "SaveWorld", "DoExit"]);
    }
    const wrong = entryWith("ark-se", { controlPort: port, adminPassword: "rossz" });
    const state = emptyState();
    await assert.rejects(arkEvolved.probe!(wrong, state));
    assert.equal(state.ready, false);
  });
});

test("7 Days to Die is asked over telnet", async () => {
  const heard: string[] = [];
  let loaded = false;
  const server = net.createServer((socket) => {
    socket.on("error", () => undefined);
    socket.write("*** Connected with 7DTD server.\r\n");
    socket.on("data", (chunk) => {
      for (const command of String(chunk).split("\r\n").filter(Boolean)) {
        heard.push(command);
        if (command === "lp" && !loaded) socket.end("*** ERROR: can only be executed when a game is started\r\n");
        else if (command === "lp") {
          socket.write("0. id=171, Réka, pos=(1.0, 2.0, 3.0), rot=(0, 0, 0)\r\n");
          setTimeout(() => socket.write("Total of 1 in the game\r\n"), 20);
        } else if (command === "saveworld") socket.write("World saved\r\n");
        else socket.end();
      }
    });
  });
  await listening(server, async (port) => {
    const entry = entryWith("7-days-to-die", { controlPort: port });
    const state = emptyState();
    await assert.rejects(sevenDays.probe!(entry, state));
    assert.equal(state.ready, false);
    loaded = true;
    await sevenDays.probe!(entry, state);
    assert.deepEqual([...state.names], [["171", "Réka"]]);
    heard.length = 0;
    await sevenDays.askToStop(1, () => undefined, entry, state);
    assert.deepEqual(heard, ["saveworld", "shutdown"]);
  });
  assert.throws(() => readSevenDays(emptyState(), "nothing"));
});

const bodyOf = async (request: http.IncomingMessage) => {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text;
};

test("TeamSpeak is named, locked and stopped over its WebQuery", async () => {
  const asked: [string, unknown][] = [];
  const server = http.createServer(async (request, response) => {
    if (request.headers["x-api-key"] !== "admin456") return response.writeHead(401).end("{}");
    const command = request.url!;
    asked.push([command, JSON.parse(await bodyOf(request))]);
    const ok = { code: 0, message: "ok" };
    const answers: Record<string, unknown> = {
      "/byport/7777/clientlist": {
        body: [
          { clid: "1", client_type: "1", client_nickname: "serveradmin" },
          { clid: "5", client_type: "0", client_nickname: "Réka" },
        ],
        status: ok,
      },
      "/byport/7777/privilegekeylist": { body: [{ token: "kulcs+/1", token_type: "0" }], status: ok },
    };
    response.end(JSON.stringify(answers[command] ?? { status: ok }));
  });
  await listening(server, async (port) => {
    const entry = entryWith("teamspeak", { controlPort: port });
    const state = emptyState();
    await probe(entry, state);
    await probe(entry, state);
    assert.equal(state.ready, true);
    assert.deepEqual([...state.names.values()], ["Réka"]);
    assert.equal(state.ownerKey, "kulcs+/1");
    // Told once a run, not every few seconds.
    assert.deepEqual(
      asked.filter(([command]) => command.endsWith("serveredit")),
      [["/byport/7777/serveredit", { virtualserver_name: "Árvíztűrő szerver", virtualserver_password: "titok123" }]]
    );
    await teamspeak.askToStop(1, () => undefined, entry, state);
    assert.equal(asked.at(-1)![0], "/serverprocessstop");
    await assert.rejects(probe(entryWith("teamspeak", { controlPort: port, adminPassword: "rossz" }), emptyState()));
  });
});

// 10080 is where a TeamSpeak server made here is asked, and fetch refuses it
// before anything is sent. Whichever of the refused ones is free will do.
test("programs are asked on ports that fetch refuses", async () => {
  const server = http.createServer(async (request, response) =>
    response.end(JSON.stringify({ sent: await bodyOf(request) }))
  );
  for (const port of [10080, 6697, 6669, 6566, 5061]) {
    const free = await new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => resolve(true));
    });
    if (!free) continue;
    try {
      await assert.rejects(fetch(`http://127.0.0.1:${port}/`));
      assert.deepEqual(await askHttp(`http://127.0.0.1:${port}/`, { method: "POST", body: { név: "ő" } }), {
        sent: '{"név":"ő"}',
      });
    } finally {
      server.close();
    }
    return;
  }
  assert.fail("none of the ports was free");
});

/** Answers like Palworld's REST API, and goes when it is told to. */
const FAKE_PALWORLD = `
const http = require("node:http"), fs = require("node:fs");
const [port, password, notes] = process.argv.slice(1);
const allowed = "Basic " + Buffer.from("admin:" + password).toString("base64");
console.log("Setting breakpad minidump AppID");
let ready = false;
setTimeout(() => (ready = true), 300);
http.createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk)).on("end", () => {
    if (request.headers.authorization !== allowed) return response.writeHead(401).end();
    if (!ready) return response.writeHead(503).end();
    if (request.method === "POST") fs.appendFileSync(notes, request.url + " " + body + "\\n");
    response.end(JSON.stringify({ players: [{ name: "Réka", userId: "steam_1" }] }));
    if (request.url === "/v1/api/shutdown") setTimeout(() => process.exit(0), 100);
  });
}).listen(Number(port), "127.0.0.1");`;

test(
  "a server that has to be asked is started, watched, and stopped with its world saved",
  { skip: process.platform !== "win32" },
  async () => {
    const free = await listening(net.createServer(), async (port) => port);
    const notes = path.join(dataDir, "notes.txt");
    const hosted = { ...config, controlPort: free };
    const [first, second] = ["Első", "Második"].map((name) => {
      const folder = path.join(dataDir, name);
      fs.mkdirSync(path.join(folder, "save"), { recursive: true });
      return serverRegistry.createHosted("palworld", name, folder, hosted);
    });
    assert.ok(!JSON.stringify(toPublicEntry(first)).includes("admin456"));

    // Everything but the game itself: that is replaced by the few lines above.
    const real: Partial<HostedGame> = { update: palworld.update, launch: palworld.launch };
    palworld.update = async () => undefined;
    palworld.launch = () => ({
      command: process.execPath,
      args: ["-e", FAKE_PALWORLD, String(free), "admin456", notes],
      cwd: dataDir,
      env: {},
    });
    try {
      await startServer(first);
      assert.equal(await isServerRunning(first), true);
      // Its folder is taken, and it says by whom.
      await assert.rejects(startServer(second), /Előbb állítsd le ezt: Első/);
      for (let i = 0; i < 100 && !gameState(first.id)?.ready; i++) await new Promise((r) => setTimeout(r, 100));
      assert.deepEqual(gamePlayers(first)?.names, ["Réka"]);

      await stopServer(first);
      assert.equal(await isServerRunning(first), false);
      assert.equal(
        await fsp.readFile(notes, "utf-8"),
        '/v1/api/save \n/v1/api/shutdown {"waittime":1,"message":"Hearthost"}\n'
      );
      assert.match(await fsp.readFile(consoleLogPath(first), "utf-8"), /breakpad[\s\S]*leállítva/);
      assert.equal(await startProblem(first), null);
    } finally {
      Object.assign(palworld, real);
      if (await isServerRunning(first)) await stopServer(first, 1);
    }
    assert.throws(() => readPalworld(emptyState(), {}));
    assert.equal(folderName(first.id).length, 15);
  }
);

test("every game in the catalogue has an icon, and nothing else can be asked for", async () => {
  assert.deepEqual(CATALOG.map((entry) => gameSlug(entry.name)).sort(), Object.keys(ICONS).sort());
  for (const url of Object.values(ICONS)) assert.match(url, /^https:\/\//);
  for (const slug of ["../servers.json", "constructor", "__proto__", ""]) assert.equal(await gameIcon(slug), null);
});

test("an icon is fetched once, kept, and replaced when what is kept is no picture", async () => {
  const png = Buffer.from("89504e470d0a1a0a0000", "hex");
  const real = globalThis.fetch;
  let asked = 0;
  let answer = () => new Response(png);
  globalThis.fetch = async () => (asked++, answer());
  try {
    const both = await Promise.all([gameIcon("valheim"), gameIcon("valheim")]);
    assert.deepEqual(both.map((icon) => icon?.type), ["image/png", "image/png"]);
    assert.equal(asked, 1);
    assert.deepEqual((await gameIcon("valheim"))?.data, png);
    assert.equal(asked, 1);

    fs.writeFileSync(path.join(dataDir, "game-icons", "valheim"), "broken");
    assert.equal((await gameIcon("valheim"))?.type, "image/png");
    assert.equal(asked, 2);

    // A sign-in page or an error is not an icon, and is not asked for again at once.
    answer = () => new Response("<!doctype html><title>Hello</title>");
    assert.equal(await gameIcon("rust"), null);
    assert.equal(await gameIcon("rust"), null);
    assert.equal(asked, 3);
    assert.equal(fs.existsSync(path.join(dataDir, "game-icons", "rust")), false);
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(imageType(Buffer.from("00000100010020200000", "hex")), "image/x-icon");
  assert.equal(imageType(Buffer.from("<svg onload=x>")), null);
});

test("a Rust map keeps the size it was made with", async () => {
  const sizeIn = (args: string[]) => args[args.indexOf("+server.worldsize") + 1];
  // Servers from before there was a choice were made with this one.
  assert.equal(sizeIn(rustArguments("x", "id", "log", config)), "3000");
  assert.equal(sizeIn(rustArguments("x", "id", "log", { ...config, worldSize: 1500 })), "1500");
  assert.ok([1500, 3000].includes((await rust.newConfig("x", "normal", [])).worldSize!));
});

test("a Rust backup waits until the world is really written", async () => {
  const entry = entryWith("rust", {}, fs.mkdtempSync(path.join(dataDir, "rust-")));
  const world = path.join(entry.folder, "save", "map.sav");
  fs.mkdirSync(path.dirname(world), { recursive: true });
  const server = http.createServer();
  const rcon = new WebSocketServer({ server });
  rcon.on("connection", (socket) =>
    socket.on("message", (raw) => {
      const { Identifier } = JSON.parse(String(raw)) as { Identifier: number };
      socket.send(JSON.stringify({ Identifier, Message: "", Type: "Generic" }));
      setTimeout(() => fs.writeFileSync(world, "world"), 700);
    })
  );
  await listening(server, async (port) => {
    entry.hosted!.controlPort = port;
    await rust.saveNow!(entry, () => undefined);
    assert.equal(fs.readFileSync(world, "utf-8"), "world");
    rcon.clients.forEach((socket) => socket.terminate());
  });
});

test("not getting into the makers' network is told apart from a broken server", () => {
  const log = "ERR Error starting dedicated server: Failed initializing cross platform user:\nERR NoLoginTicket:";
  assert.equal(readProblem(log), "online");
});
