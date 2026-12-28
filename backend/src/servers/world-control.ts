import { sendCommand, isServerRunning } from "./process-manager";
import { ruleName } from "./gamerules";
import type { ServerEntry } from "../types";

/**
 * One-click time and weather commands.
 *
 * Plain vanilla commands, so these work regardless of which plugins a server
 * has - the same reasoning as the player-action table. Every value is looked
 * up in a table rather than interpolated, so nothing a client sends reaches
 * the console as free text.
 */
const WORLD_COMMANDS: Record<string, string> = {
  day: "time set day",
  noon: "time set noon",
  night: "time set night",
  midnight: "time set midnight",
  clear: "weather clear",
  rain: "weather rain",
  thunder: "weather thunder",
};

/**
 * Freezing the clock is what people actually want a "always day" button for.
 * These rules have a new and an old name, and a server only knows one of them.
 */
const RULE_ACTIONS: Record<string, { names: [string, string]; value: string }> = {
  freeze_time: { names: ["advance_time", "doDaylightCycle"], value: "false" },
  resume_time: { names: ["advance_time", "doDaylightCycle"], value: "true" },
  freeze_weather: { names: ["advance_weather", "doWeatherCycle"], value: "false" },
  resume_weather: { names: ["advance_weather", "doWeatherCycle"], value: "true" },
};

export const WORLD_ACTIONS = [...Object.keys(WORLD_COMMANDS), ...Object.keys(RULE_ACTIONS)];

export class WorldControlError extends Error {}

export async function runWorldAction(entry: ServerEntry, action: string): Promise<void> {
  const rule = RULE_ACTIONS[action];
  const command = rule ? `gamerule ${ruleName(entry, ...rule.names)} ${rule.value}` : WORLD_COMMANDS[action];
  if (!command) {
    throw new WorldControlError(`Unknown world action: ${action}`);
  }
  if (!(await isServerRunning(entry))) {
    throw new WorldControlError("A szervernek futnia kell ehhez a parancshoz.");
  }
  await sendCommand(entry, command);
}
