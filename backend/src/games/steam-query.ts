import dgram from "node:dgram";
import type { GameState } from "./game";

/**
 * Asking a server the way Steam's own server list does (A2S, as described at
 * developer.valvesoftware.com). Any game that shows up in that list answers.
 */

const TIMEOUT_MS = 3_000;
const INFO = Buffer.from("\xff\xff\xff\xffTSource Engine Query\0", "latin1");
const PLAYERS = Buffer.from("\xff\xff\xff\xffU", "latin1");
const CHALLENGE = 0x41;

/** Asks, and once more with the number it wants to see first. */
function ask(port: number, question: Buffer, first: Buffer, expected: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    const end = (settle: () => void) => {
      clearTimeout(timer);
      socket.close();
      settle();
    };
    const timer = setTimeout(() => end(() => reject(new Error("Nem érkezett válasz."))), TIMEOUT_MS);
    const send = (challenge: Buffer) => socket.send(Buffer.concat([question, challenge]), port, "127.0.0.1");
    socket.on("error", (err) => end(() => reject(err)));
    socket.on("message", (answer) => {
      if (answer.length < 5 || answer.readInt32LE(0) !== -1) return;
      if (answer[4] === CHALLENGE) send(answer.subarray(5, 9));
      else if (answer[4] === expected) end(() => resolve(answer.subarray(5)));
    });
    send(first);
  });
}

/** Reads text up to its closing zero, and says where the rest begins. */
function text(from: Buffer, at: number): [string, number] {
  const end = from.indexOf(0, at);
  if (end < 0) throw new Error("Cut short");
  return [from.toString("utf-8", at, end), end + 1];
}

/** How many people are in, the server's own robots not among them. */
export function readCount(info: Buffer): number {
  let at = 1;
  // Its name, its map, its folder, and the game's name.
  for (let i = 0; i < 4; i++) [, at] = text(info, at);
  // Then the game's number on two bytes, players, seats, robots.
  if (info.length < at + 5) throw new Error("Cut short");
  return Math.max(0, info[at + 2] - info[at + 4]);
}

export function readNames(list: Buffer): string[] {
  const names: string[] = [];
  let at = 1;
  for (let i = 0; i < list[0] && at < list.length; i++) {
    const [name, next] = text(list, at + 1);
    names.push(name);
    // Their score and how long they have been in, on four bytes each.
    at = next + 8;
  }
  return names;
}

/** Notes who is in. Failing means it does not answer, or not yet. */
export async function steamQuery(port: number, state: GameState): Promise<void> {
  state.players = readCount(await ask(port, INFO, Buffer.alloc(0), 0x49));
  state.ready = true;
  const names =
    state.players === 0 ? [] : readNames(await ask(port, PLAYERS, Buffer.from([255, 255, 255, 255]), 0x44).catch(() => Buffer.of(0)));
  // Somebody still on the way in has no name yet.
  state.names = new Map(names.filter(Boolean).map((name, i) => [`${i} ${name}`, name]));
}
