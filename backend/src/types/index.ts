export interface RconConfig {
  enabled: boolean;
  host: string;
  port: number;
  password: string;
}

export interface ScheduledRestartConfig {
  enabled: boolean;
  // 24h "HH:MM", local time of the machine running the dashboard.
  time: string;
}

export interface CrashRestartConfig {
  enabled: boolean;
  // Give up after this many restarts inside the rolling window, so a server
  // that crashes on startup can't be restarted forever.
  maxAttempts: number;
}

export interface TimeMachineConfig {
  enabled: boolean;
  intervalMinutes: number;
  maxSnapshots: number;
}

export type HostedGameId =
  | "minecraft-bedrock"
  | "valheim"
  | "terraria"
  | "core-keeper"
  | "palworld"
  | "ark-se"
  | "ark-sa"
  | "rust"
  | "7-days-to-die"
  | "teamspeak"
  | "farming-17"
  | "farming-19"
  | "farming-22"
  | "farming-25"
  | "avorion"
  | "necesse"
  | "vintage-story"
  | "barotrauma"
  | "mindustry"
  | "luanti"
  | "v-rising"
  | "sons-of-the-forest"
  | "the-forest"
  | "abiotic-factor"
  | "enshrouded"
  | "project-zomboid"
  | "satisfactory"
  | "counter-strike-source"
  | "garrys-mod"
  | "team-fortress-2"
  | "left-4-dead-2"
  | "half-life-2-deathmatch"
  | "day-of-defeat-source"
  | "wreckfest";
export type Game = "minecraft" | HostedGameId;

/** What a server of another game is told; which of these depends on the game. */
export interface HostedConfig {
  /** One of the game's own difficulties. */
  preset: string;
  port?: number;
  password?: string;
  /** What friends type in to find it, where that can be chosen. */
  gameId?: string;
  /** Where the game announces itself, when that is a port of its own. */
  queryPort?: number;
  /** For passing files around, in TeamSpeak. */
  filePort?: number;
  /** Where this program talks to the server, and the password it does that with. */
  controlPort?: number;
  adminPassword?: string;
  /** What Rust makes its map out of. */
  seed?: number;
  /** How large that map is; it cannot change without becoming another one. */
  worldSize?: number;
  /** Where the game is installed, for a server that comes with it. */
  gameDir?: string;
  /** "1.2.3.4:19132": what it is called outside, where players have to be told. */
  publicAddress?: string;
}

export interface ServerEntry {
  id: string;
  /** Entries from before there was a choice are Minecraft; see the registry. */
  game: Game;
  /** For every game but Minecraft. Holds the password, so it never leaves as it is. */
  hosted?: HostedConfig;
  name: string;
  folder: string;
  startScript: string;
  screenName: string;
  stopCommand: string;
  rcon: RconConfig;
  scheduledRestart: ScheduledRestartConfig;
  crashRestart: CrashRestartConfig;
  timeMachine: TimeMachineConfig;
  /** Set when it closes while nobody is in, and starts again when somebody comes. */
  sleep?: { locale: string };
  /** For a Java server that phones can join too: the port they come in by. */
  bedrock?: { port: number; publicAddress?: string };
  createdAt: string;
  updatedAt: string;
  order: number;
}

export interface ServerEntryInput {
  name: string;
  folder: string;
  startScript: string;
  stopCommand?: string;
  rcon?: Partial<RconConfig>;
  scheduledRestart?: Partial<ScheduledRestartConfig>;
  crashRestart?: Partial<CrashRestartConfig>;
  timeMachine?: Partial<TimeMachineConfig>;
}

export interface ResourceUsage {
  cpuPercent: number;
  memoryMb: number;
  /** Null where /proc is unavailable. */
  uptimeSeconds: number | null;
}

export interface BackupInfo {
  filename: string;
  size: number;
  createdAt: string;
  /** Files a running server kept locked, so they are not in this backup. */
  skipped?: string[];
}

export interface ServerStatus {
  id: string;
  running: boolean;
  players?: {
    online: number;
    max: number;
    names: string[];
  };
}

export interface FileEntryInfo {
  name: string;
  type: "file" | "directory" | "symlink";
  size: number;
  mtime: string;
}

export interface ServerPermissions {
  console: boolean;
  files: boolean;
  players: boolean;
  settings: boolean;
}

export interface UserRecord {
  id: string;
  username: string;
  passwordHash: string;
  isAdmin: boolean;
  permissions: Record<string, ServerPermissions>;
  createdAt: string;
  updatedAt: string;
}

export type UserPublic = Omit<UserRecord, "passwordHash">;

export interface UserInput {
  username: string;
  password?: string;
  isAdmin?: boolean;
  permissions?: Record<string, Partial<ServerPermissions>>;
}

export type ServerInstallType =
  | "paper"
  | "purpur"
  | "vanilla"
  | "fabric"
  | "quilt"
  | "forge"
  | "neoforge"
  | "bungeecord"
  | "velocity";

export interface ServerInstallSettings {
  memoryMb?: number;
  port?: number;
  motd?: string;
  difficulty?: string;
  gamemode?: string;
  maxPlayers?: number;
}

export interface ServerInstallInput {
  name: string;
  folder: string;
  rcon?: { enabled: boolean; port: number; password: string };
  type: ServerInstallType;
  version: string;
  settings?: ServerInstallSettings;
  /**
   * The caller says the person in front of them accepted Mojang's EULA.
   *
   * Required for anything that runs a Minecraft server, because writing
   * `eula=true` is that acceptance and it is not the dashboard's to give. A
   * proxy is not a Minecraft server and has no eula.txt, so it does not ask.
   */
  acceptEula?: boolean;
}
