/**
 * What a running Valheim server has said about itself.
 *
 * It has no RCON and takes no commands, so its own output is the only thing
 * that tells whether it has loaded, which code gets people in, and how many of
 * them there are. Kept in memory: the server is a child of this process and
 * neither outlives the other.
 */

export interface ValheimState {
  /** It has loaded its world, and can be asked to stop. */
  ready: boolean;
  /** It has started to shut down by itself, so asking again helps nobody. */
  quitting: boolean;
  joinCode: string | null;
  players: number;
}

export const MAX_VALHEIM_PLAYERS = 10;

const states = new Map<string, ValheimState>();

export function emptyState(): ValheimState {
  return { ready: false, quitting: false, joinCode: null, players: 0 };
}

/**
 * Takes in one line of the log.
 *
 * After a restart the first line about the code can still name the previous
 * one, followed a moment later by "Created new join code". The last one said is
 * the one that works.
 */
export function readLine(state: ValheimState, line: string): void {
  // A player's name can be anything, including a copy of one of these lines, so
  // only the part before the first quote or after the last one is believed.
  const start = line.replace(/^\d\d\/\d\d\/\d{4} \d\d:\d\d:\d\d: /, "");
  if (/^Game server connected/.test(start)) state.ready = true;
  if (/^Game - OnApplicationQuit/.test(start)) state.quitting = true;
  if (/^Created new join code (\d{4,8}) for session /.test(start)) state.joinCode = RegExp.$1;

  if (!/^(?:New session server|Session|Player joined server|Player connection lost server) "/.test(start)) return;
  const tail = start.slice(start.lastIndexOf('"') + 1);
  const code = /\bjoin code (\d{4,8})\b/.exec(tail);
  if (code) state.joinCode = code[1];
  const count = /\b(\d{1,3}) player\(s\)/.exec(tail);
  if (count) state.players = Number(count[1]);
}

/** Starts listening to a fresh run; the result takes its output as it comes. */
export function watchValheim(serverId: string): { output: (chunk: Buffer) => void; ended: () => void } {
  const state = emptyState();
  states.set(serverId, state);
  let rest = "";
  return {
    output: (chunk) => {
      const lines = (rest + chunk.toString("utf-8")).split(/\r?\n/);
      rest = lines.pop()!.slice(-4096);
      for (const line of lines) readLine(state, line);
    },
    ended: () => {
      if (states.get(serverId) === state) states.delete(serverId);
    },
  };
}

export function valheimState(serverId: string): ValheimState | null {
  return states.get(serverId) ?? null;
}

/** The same shape RCON gives for Minecraft, and null until it has loaded. */
export function valheimPlayers(serverId: string) {
  const state = states.get(serverId);
  if (!state?.ready) return undefined;
  return {
    online: state.players,
    max: MAX_VALHEIM_PLAYERS,
    names: [] as string[],
    fetchedAt: new Date().toISOString(),
  };
}
