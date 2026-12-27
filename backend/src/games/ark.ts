import path from "node:path";
import {
  asciiName,
  assertSimplePassword,
  newPassword,
  onWindows,
  saveDir,
  type GameState,
  type HostedGame,
} from "./game";
import { folderName, freePort, isTcpFree, isUdpFree, linkFolder } from "./game-files";
import { sourceRcon } from "./remote";
import { steamApp } from "./steam-app";
import type { HostedConfig } from "../types";

/**
 * Running an ARK server, on Windows: Survival Evolved and Survival Ascended.
 *
 * Both take their settings as one long address with question marks, and keep
 * their worlds inside their own folder under a name that can be chosen. That
 * name is made to lead to the server's own folder.
 *
 * Asked and stopped over RCON. The switches are those of ark.wiki.gg and of the
 * launch entries on Steam.
 */

const MAX_PLAYERS = 10;

const options = (name: string, id: string, config: HostedConfig): string[] => [
  "listen",
  `SessionName=${asciiName(name).replace(/[?=]/g, "")}`,
  `ServerPassword=${config.password}`,
  "RCONEnabled=True",
  `RCONPort=${config.controlPort}`,
  `serverPVE=${config.preset === "pvp" ? "False" : "True"}`,
  `AltSaveDirectoryName=${folderName(id)}`,
];

export function evolvedArguments(name: string, id: string, config: HostedConfig): string[] {
  return [
    [
      "TheIsland",
      ...options(name, id, config),
      `Port=${config.port}`,
      `QueryPort=${config.queryPort}`,
      `MaxPlayers=${MAX_PLAYERS}`,
      `ServerAdminPassword=${config.adminPassword}`,
    ].join("?"),
    "-NoBattlEye",
  ];
}

export function ascendedArguments(name: string, id: string, config: HostedConfig): string[] {
  return [
    [
      "TheIsland_WP",
      ...options(name, id, config),
      // Has to be the last one: it takes whatever follows as part of the password.
      `ServerAdminPassword=${config.adminPassword}`,
    ].join("?"),
    // Written as "?Port=" it is ignored, and the server takes 7777.
    `-port=${config.port}`,
    `-WinLiveMaxPlayers=${MAX_PLAYERS}`,
    "-NoBattlEye",
  ];
}

/** "0. Name, 00021234abcd" a line, or one sentence that nobody is there. */
export function readPlayers(state: GameState, answer: string): void {
  state.ready = true;
  state.names = new Map(
    answer.split("\n").flatMap((line) => {
      const found = /^\s*\d+\. (.+), ([0-9a-z]+)\s*$/i.exec(line);
      return found ? [[found[2], found[1]] as [string, string]] : [];
    })
  );
}

interface Edition {
  id: "ark-se" | "ark-sa";
  label: string;
  appId: string;
  exe: string;
  downloadMb: number;
  neededGb: number;
  minimumMemoryMb: number;
  roomyMemoryMb: number;
  args: (name: string, id: string, config: HostedConfig) => string[];
}

function ark(edition: Edition): HostedGame {
  const exe = path.join("ShooterGame", "Binaries", "Win64", edition.exe);
  const app = steamApp(edition.appId, edition.id, exe, edition.label);
  const ascended = edition.id === "ark-sa";
  return {
    id: edition.id,
    label: edition.label,
    presets: ["pve", "pvp"],
    defaultPreset: "pve",
    presetFixed: false,
    maxPlayers: MAX_PLAYERS,
    joinBy: "address",
    // Survival Evolved is found by its query port, and then says itself which
    // port to go to. Both have to be the same from the outside.
    tunnel: ascended
      ? { type: null, protocol: "udp", byIp: true }
      : {
          type: null,
          protocol: "udp",
          byIp: true,
          count: 3,
          joinOffset: 2,
          adopt: (config, port) => ({ ...config, port, queryPort: port + 2 }),
        },
    routerPorts: ({ port, queryPort }) =>
      ascended
        ? [{ protocol: "UDP", from: port! }]
        : [
            { protocol: "UDP", from: port!, to: port! + 1 },
            { protocol: "UDP", from: queryPort! },
          ],
    commands: false,
    downloadMb: edition.downloadMb,
    neededBytes: edition.neededGb * 1024 ** 3,
    minimumMemoryMb: edition.minimumMemoryMb,
    roomyMemoryMb: edition.roomyMemoryMb,
    untested: true,

    supported: onWindows,
    installed: app.installed,
    update: app.update,
    newConfig: async (name, preset, others) => ({
      preset,
      port: await freePort(7777, 2, others, async (port) => (await isUdpFree(port)) && (await isUdpFree(port + 1))),
      ...(ascended ? {} : { queryPort: await freePort(27015, 1, others, isUdpFree) }),
      controlPort: await freePort(27020, 1, others, isTcpFree),
      password: newPassword(name),
      adminPassword: newPassword(),
    }),
    assertConfig: (_name, config) => assertSimplePassword(config.password),
    launch: async (entry) => {
      await linkFolder(path.join(app.dir(), "ShooterGame", "Saved", folderName(entry.id)), saveDir(entry));
      return {
        command: path.join(app.dir(), exe),
        args: edition.args(entry.name, entry.id, entry.hosted!),
        cwd: path.dirname(path.join(app.dir(), exe)),
        env: {},
      };
    },
    read: () => undefined,
    probe: async (entry, state) => readPlayers(state, await sourceRcon(entry, "ListPlayers")),
    stopsWhileLoading: false,
    worldFile: /\.ark$/,
    askToStop: async (_pid, _type, entry, state) => {
      // It answers nothing while it writes a large world, but does both in turn.
      await sourceRcon(entry, "SaveWorld").catch(() => undefined);
      await sourceRcon(entry, "DoExit");
      if (state) state.quitting = true;
    },
    saveNow: async (entry) => void (await sourceRcon(entry, "SaveWorld")),
  };
}

export const arkEvolved = ark({
  id: "ark-se",
  label: "ARK: Survival Evolved",
  appId: "376030",
  exe: "ShooterGameServer.exe",
  downloadMb: 21_300,
  neededGb: 25,
  // Had taken 8.3 GB and was still loading when it was tried.
  minimumMemoryMb: 12_000,
  roomyMemoryMb: 16_000,
  args: evolvedArguments,
});

export const arkAscended = ark({
  id: "ark-sa",
  label: "ARK: Survival Ascended",
  appId: "2430930",
  exe: "ArkAscendedServer.exe",
  downloadMb: 13_800,
  neededGb: 18,
  minimumMemoryMb: 14_000,
  roomyMemoryMb: 28_000,
  args: ascendedArguments,
});
