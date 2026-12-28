import type net from "node:net";

/**
 * What the Minecraft of phones asks before it joins, answered for a server that
 * is asleep.
 *
 * It asks over HTTP on the server's port. A GET is being looked at in the list,
 * which happens all the time; a POST is somebody trying to get in.
 */

const LISTING = "/v1/join";
const MAX_REQUEST = 16 * 1024;

/** What a running server says about itself, to be shown while it sleeps. */
export async function readListing(port: number): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}${LISTING}`, { signal: AbortSignal.timeout(3_000) });
    const listing = (await res.json()) as unknown;
    return res.ok && listing !== null && typeof listing === "object" ? (listing as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const answer = (status: string, body = ""): string =>
  `HTTP/1.1 ${status}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`;

export const greetBedrock =
  (listing: Record<string, unknown> | null, asleep: string) =>
  (socket: net.Socket, wake: () => void): void => {
    let data = "";
    socket.on("data", (chunk: Buffer) => {
      if (socket.writableEnded) return;
      data += chunk.toString("latin1");
      if (!data.includes("\r\n\r\n")) {
        if (data.length > MAX_REQUEST) socket.destroy();
        return;
      }
      const [, method, where] = /^(GET|POST) ([^ ?]+)\S* HTTP\/1\.[01]\r\n/.exec(data) ?? [];
      if (method === "GET" && where === LISTING && listing) {
        // The second line in the list of servers, where there is room for a word.
        socket.end(answer("200 OK", JSON.stringify({ ...listing, level: asleep, players: 0 })));
      } else if (method === "POST" && where.startsWith(`${LISTING}/`)) {
        socket.end(answer("503 Service Unavailable"));
        wake();
      } else {
        socket.end(answer(where === LISTING ? "503 Service Unavailable" : "404 Not Found"));
      }
    });
  };
