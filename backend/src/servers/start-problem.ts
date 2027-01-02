import fsp from "node:fs/promises";
import { consoleLogPath } from "./process-manager";
import type { ServerEntry } from "../types";

/**
 * Why a stopped server is stopped, when it did not mean to be.
 *
 * The answer is always in the console, a hundred lines up and in the words of
 * a Java stack trace. A handful of causes cover nearly every first server, so
 * those are recognised here and named by a code the interface can explain.
 */

export type StartProblem = "port" | "memory" | "eula" | "java" | "locked" | "online" | "other";

const CAUSES: [StartProblem, RegExp][] = [
  // Valheim and 7 Days to Die shut themselves down in an orderly way when they
  // cannot sign in.
  ["online", /Failed to login server to PlayFab backend|Failed initializing cross platform user/],
  ["port", /FAILED TO BIND TO PORT/i],
  ["memory", /OutOfMemoryError|Could not reserve enough space|insufficient memory for the Java Runtime/i],
  ["eula", /You need to agree to the EULA/i],
  [
    "java",
    /UnsupportedClassVersionError|requires running the server with Java|java(?:\.exe)?['"]? is not recognized|java: (?:command )?not found/i,
  ],
  // Windows says it in the computer's own language, so there it is known by the
  // place it happened at.
  ["locked", /session\.lock: already locked|LockException|LevelStorageException.*lock|DirectoryLock\.create/i],
];

/** What the server prints when it was asked to stop. */
const STOPPED_ON_REQUEST = /Stopping (?:the )?server|Closing pending connections|Shutting down the proxy|Game - OnApplicationQuit|Got quit request|Saving before exit|\[dashboard\] leállítva/i;

const TAIL_BYTES = 64 * 1024;

export function readProblem(log: string): StartProblem | null {
  for (const [problem, pattern] of CAUSES) if (pattern.test(log)) return problem;
  // Terraria leaves without a word when something else has its port, having got
  // as far as offering its console.
  const console = log.includes("Type 'help' for a list of commands");
  if (console && !log.includes("Server started") && !STOPPED_ON_REQUEST.test(log)) return "port";
  return log.trim() === "" || STOPPED_ON_REQUEST.test(log) ? null : "other";
}

/** Null when it was stopped on purpose, or has never run. */
export async function startProblem(entry: ServerEntry): Promise<StartProblem | null> {
  // The log starts afresh with every start, so this is only about the last run.
  const file = await fsp.open(consoleLogPath(entry), "r").catch(() => null);
  if (!file) return null;
  try {
    const { size } = await file.stat();
    const length = Math.min(size, TAIL_BYTES);
    const { buffer } = await file.read(Buffer.alloc(length), 0, length, size - length);
    return readProblem(buffer.toString("utf-8"));
  } finally {
    await file.close();
  }
}
