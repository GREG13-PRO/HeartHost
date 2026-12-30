import crypto from "node:crypto";
import path from "node:path";
import type { ReportProgress } from "../servers/install-progress";
import type { HostedConfig, HostedGameId, ServerEntry } from "../types";

/**
 * What a game other than Minecraft has to bring to be hosted here.
 *
 * Minecraft came first and has its own way through the program: start scripts,
 * RCON, server.properties. These games have none of that. Their files are
 * fetched once and shared by every server of the game, a server's folder holds
 * only its world, and what is known about a running one is read off its output.
 */
export interface HostedGame {
  id: HostedGameId;
  label: string;
  /** Difficulties, in the order they are offered. */
  presets: string[];
  defaultPreset: string;
  /** Whether the difficulty belongs to the world and cannot change later. */
  presetFixed: boolean;
  maxPlayers: number;
  /** How friends get in; the interface has its own words for each. */
  joinBy: "code" | "address";
  /** For games that can be joined through an address from playit.gg. */
  tunnel?: TunnelKind;
  /** Tells players itself where to go, so it has to know its address outside. */
  announces?: boolean;
  /** What a router has to let through for friends from outside. */
  routerPorts?(config: HostedConfig): PortRange[];
  /** Whether the server reads commands from its console. */
  commands: boolean;
  /** Roughly, to be told before anything is fetched. */
  downloadMb: number;
  /** For the download and unpacking it, with room for a world. */
  neededBytes: number;
  /** With less than this, playing on the same machine is worth a warning. */
  roomyMemoryMb: number;
  /** With less than this it will hardly run at all. */
  minimumMemoryMb?: number;
  /** Written from the makers' descriptions, and never seen running yet. */
  untested?: boolean;
  /** A licence that has to be agreed to before there is a server. */
  licence?: string;
  /** Servers that name the same thing here cannot run side by side. */
  oneAtATime?: string;
  /** The server comes with the game; nothing is downloaded, but it has to be found. */
  ownCopy?: { find(): string | null };

  supported(): boolean;
  installed(): boolean;
  /** Fetches the server or brings it up to date; runs before every start. */
  update(report?: ReportProgress): Promise<void>;
  newConfig(name: string, preset: string, others: ServerEntry[], gameDir?: string): Promise<HostedConfig>;
  assertConfig(name: string, config: HostedConfig): void;
  launch(entry: ServerEntry): Launch | Promise<Launch>;
  /** Takes in one line of output. */
  read(state: GameState, line: string): void;
  /** For one that writes its output to a file instead; null until there is one. */
  logFile?(entry: ServerEntry): string | null;
  /**
   * Asks a running one how it is, every few seconds. Failing is an answer too:
   * it has not loaded yet.
   */
  probe?(entry: ServerEntry, state: GameState): Promise<void>;
  /** A web page of its own that it is run from. */
  panel?(entry: ServerEntry): { port: number; username: string | null; passphrase: string | null };
  /** Output nobody needs to see or keep, such as a thousand lines of progress. */
  isNoise?(line: string): boolean;
  /** Whether it can be asked to stop before it has loaded. */
  stopsWhileLoading: boolean;
  /** True while stopping it on the spot would lose nothing. */
  nothingToLose?(entry: ServerEntry): boolean;
  /** Its world is only sure to be written out when it closes. */
  savesOnClose?: boolean;
  /** Its world, among the files of the save folder. */
  worldFile: RegExp;
  /** What to say when there is no world yet and stopping it would not make one. */
  notSavedYet?: string;
  /** Why its world cannot be copied from here at all. */
  noBackup?: string;
  /** Why it must not be stopped right now, or null. */
  cannotStop?(pid: number): Promise<string | null>;
  /** Asks it to save and close. */
  askToStop(
    pid: number,
    type: (command: string) => void,
    entry: ServerEntry,
    state: GameState | null
  ): Promise<void>;
  /**
   * Whether this is somebody trying to join. With it, a server can sleep while
   * nobody is in: this program then listens on its ports in its place.
   */
  wakesOn?(data: Buffer): boolean;
  /** Tells somebody who came over TCP why they are not let in, in the game's words. */
  turnAway?(text: string): Buffer;
  /** Asked over HTTP by those who want in; it can sleep then too. See bedrock-door.ts. */
  joinsOverHttp?: boolean;
  /** Has a running one write its world out, for a backup that is up to date. */
  saveNow?(entry: ServerEntry, type: (command: string) => void): Promise<void>;
}

export interface TunnelKind {
  /** What playit.gg calls the game, or null for a plain port. */
  type: string | null;
  /** Both means the same port number for the two of them. */
  protocol: "tcp" | "udp" | "both";
  /** The game has trouble with names, so its address is given in numbers. */
  byIp?: boolean;
  /** How many ports in a row it needs, when that is more than one. */
  count?: number;
  /**
   * The game tells its port to those who join, so the server has to use the very
   * port the public address has. Gives its settings with that port in them.
   */
  adopt?(config: HostedConfig, port: number): HostedConfig;
  /** How far from the first one is the port that people join by. */
  joinOffset?: number;
}

export interface PortRange {
  protocol: "TCP" | "UDP";
  from: number;
  to?: number;
}

/** "TCP 26900, UDP 26900–26903" */
export const portsText = (ranges: PortRange[]): string =>
  ranges.map(({ protocol, from, to }) => `${protocol} ${from}${to ? `–${to}` : ""}`).join(", ");

export interface Launch {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** How the server reads its console, when that is not UTF-8. */
  inputEncoding?: BufferEncoding;
}

/** What a running server has said about itself. */
export interface GameState {
  /** It has loaded its world, and people can join. */
  ready: boolean;
  /** It is already closing, so asking again helps nobody. */
  quitting: boolean;
  /** Only for games that make up a code of their own. */
  joinCode: string | null;
  /** How many are in, where the game only says that. */
  players: number;
  /** Who is in, by the game's own key for them, where it says that. */
  names: Map<string, string>;
  /** Makes whoever uses it first the owner, in TeamSpeak. */
  ownerKey: string | null;
}

export const emptyState = (): GameState => ({
  ready: false,
  quitting: false,
  joinCode: null,
  players: 0,
  names: new Map(),
  ownerKey: null,
});

/** Something the person can act on, as opposed to a fault in the program. */
export class GameError extends Error {}

export const onWindows = () => process.platform === "win32" && process.arch === "x64";

/** Everything a server owns. What a backup copies is this and nothing else. */
export const saveDir = (entry: ServerEntry) => path.join(entry.folder, "save");

/** Short enough to read out over a call, without letters that look alike. */
export function newPassword(serverName = ""): string {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789";
  for (;;) {
    const password = Array.from({ length: 8 }, () => letters[crypto.randomInt(letters.length)]).join("");
    if (!serverName.toLowerCase().includes(password)) return password;
  }
}

/** The games refuse to start on these, with a message nobody would find. */
export function assertPassword(password: unknown, serverName: string): asserts password is string {
  if (typeof password !== "string" || !/^[!#-~]{5,32}$/.test(password) || password.startsWith("-")) {
    throw new GameError("A jelszó 5-32 karakter legyen, ékezet, szóköz és idézőjel nélkül.");
  }
  if (serverName.toLowerCase().includes(password.toLowerCase())) {
    throw new GameError("A jelszó nem szerepelhet a szerver nevében.");
  }
}

/** For the games that put it into a line of their own, where any sign may mean something. */
export function assertSimplePassword(password: unknown): asserts password is string {
  if (typeof password !== "string" || !/^[A-Za-z0-9]{5,32}$/.test(password)) {
    throw new GameError("A jelszó 5-32 betű vagy szám legyen, ékezet, szóköz és írásjel nélkül.");
  }
}

/** A name that cannot turn into a switch or a second line of settings. */
export const plainName = (name: string) =>
  name.replace(/^[-\s]+/, "").replace(/["\\\p{Cc}]/gu, "").trim() || "Hearthost";

/** The same in plain letters, for games that make a mess of accents. */
export const asciiName = (name: string) =>
  plainName(
    name
      .normalize("NFD")
      .replace(/[^\x20-\x7e]/g, "")
      .replace(/ {2,}/g, " ")
  );
