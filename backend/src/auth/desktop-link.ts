import crypto from "node:crypto";

/**
 * The line between the desktop app and the backend it started.
 *
 * The app owns this process, so it can speak to it directly rather than over
 * the network. Two things use that: signing in without a password, and closing
 * without killing the servers in the middle of a save.
 *
 * The sign-in secret arrives over this line, never through the environment or
 * the command line, both of which other programs can read. It is new on every
 * start and held only in memory. Without the app there is no line, so on an
 * ordinary server none of this exists.
 */

let token: Buffer | null = null;

const digest = (value: string) => crypto.createHash("sha256").update(value).digest();

export function setDesktopToken(value: string): void {
  token = value.length >= 32 ? digest(value) : null;
}

export function desktopLinkActive(): boolean {
  return token !== null;
}

export function isDesktopToken(value: unknown): boolean {
  if (!token || typeof value !== "string") return false;
  // Both sides are hashed first, so the comparison takes the same time
  // whatever length was sent.
  return crypto.timingSafeEqual(digest(value), token);
}

export function connectDesktopApp(app: {
  /** Names of the servers that stop when this process does. */
  running: () => Promise<string[]>;
  shutdown: () => Promise<void>;
}): void {
  if (!process.send) return;
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    void app
      .shutdown()
      .catch(() => undefined)
      .finally(() => process.exit(0));
  };
  process.on("message", (message: { type?: string; token?: string }) => {
    if (message?.type === "token" && typeof message.token === "string") {
      setDesktopToken(message.token);
      process.send?.({ type: "ready" });
    }
    if (message?.type === "running") {
      void app.running().then((names) => process.send?.({ type: "running", names }));
    }
    if (message?.type === "shutdown") close();
  });
  // The app is gone, however that happened. The servers still get to save.
  process.on("disconnect", close);
}
