import https from "node:https";
import os from "node:os";
import path from "node:path";
import { pressCtrlC } from "./ctrl-c";
import { onWindows, saveDir, type HostedGame } from "./game";
import { freePort, isTcpFree, isUdpFree, linkFolder } from "./game-files";
import { steamApp } from "./steam-app";
import type { HostedConfig } from "../types";

/**
 * Running a Satisfactory server, on Windows, as satisfactory.wiki.gg describes.
 *
 * Its name, its password and its world are not set here but in the game, by
 * whoever joins first. It keeps its worlds in the account's own folder and
 * takes no other place for them, so that folder is made to lead to the server
 * being started, which also means one of them at a time.
 */

const EXE = path.join("Engine", "Binaries", "Win64", "FactoryServer-Win64-Shipping-Cmd.exe");
const app = steamApp("1690800", "satisfactory", EXE, "Satisfactory");
const MAX_PLAYERS = 4;
const savesFolder = () =>
  path.join(
    process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
    ...["FactoryGame", "Saved", "SaveGames", "server"]
  );

export const launchArguments = (config: HostedConfig): string[] => [
  "FactoryGame",
  "-log",
  "-unattended",
  `-Port=${config.port}`,
  `-ReliablePort=${config.filePort}`,
];

/** Whether it answers at all; that takes nobody's password. */
export function healthy(port: number): Promise<void> {
  const body = JSON.stringify({ function: "HealthCheck", data: { clientCustomData: "" } });
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        host: "127.0.0.1",
        port,
        path: "/api/v1",
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
        // It signs its own certificate, and this never leaves the computer.
        rejectUnauthorized: false,
        agent: false,
        signal: AbortSignal.timeout(5_000),
      },
      (answer) => {
        answer.resume();
        if (answer.statusCode === 200) resolve();
        else reject(new Error(`HTTP ${answer.statusCode}`));
      }
    );
    request.on("error", reject);
    request.end(body);
  });
}

export const satisfactory: HostedGame = {
  id: "satisfactory",
  label: "Satisfactory",
  presets: ["normal"],
  defaultPreset: "normal",
  presetFixed: false,
  maxPlayers: MAX_PLAYERS,
  joinBy: "address",
  routerPorts: ({ port, filePort }) => [
    { protocol: "TCP", from: port! },
    { protocol: "UDP", from: port! },
    { protocol: "TCP", from: filePort! },
  ],
  commands: false,
  downloadMb: 14_900,
  neededBytes: 20 * 1024 ** 3,
  minimumMemoryMb: 7_000,
  roomyMemoryMb: 20_000,
  oneAtATime: "satisfactory",
  untested: true,

  supported: onWindows,
  installed: app.installed,
  update: app.update,
  newConfig: async (_name, preset, others) => ({
    preset,
    port: await freePort(7777, 1, others, async (port) => (await isTcpFree(port)) && (await isUdpFree(port))),
    filePort: await freePort(8888, 1, others, isTcpFree),
  }),
  assertConfig: () => undefined,
  launch: async (entry) => {
    await linkFolder(savesFolder(), saveDir(entry));
    return {
      command: path.join(app.dir(), EXE),
      args: launchArguments(entry.hosted!),
      cwd: app.dir(),
      env: {},
    };
  },
  read: () => undefined,
  probe: async (entry, state) => {
    await healthy(entry.hosted!.port!);
    state.ready = true;
  },
  stopsWhileLoading: false,
  worldFile: /\.sav$/,
  askToStop: (pid) => pressCtrlC(pid),
};
