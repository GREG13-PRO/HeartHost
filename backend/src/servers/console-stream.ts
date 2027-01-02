import { spawn } from "node:child_process";
import type { ServerEntry } from "../types";
import { consoleLogPath } from "./process-manager";
import { followFile, hasTail } from "./file-tail";

type OutputListener = (chunk: Buffer) => void;

/**
 * Subscribes to live console output for a server by tailing its logfile
 * (servers are started with stdout piped through `tee` into this file, see
 * process-manager). Returns an unsubscribe function.
 *
 * Everybody gets a tail of their own. One shared by all showed its history only
 * to whoever came first: a second person, or a phone beside the computer, looked
 * at an empty console until the server next said something.
 *
 * This deliberately does NOT attach with `screen -x`. An interactive attach
 * streams screen's full-window *redraws* - absolute cursor addressing sized to
 * an exact terminal geometry - and feeding that into a read-only xterm of a
 * different size produced a runaway redraw loop that spat out endless blank
 * lines (which is exactly the "console keeps inserting empty lines" bug). The
 * logfile instead holds the inner program's plain, line-based stdout/stderr, so
 * tailing it is stable no matter the viewer's terminal size.
 */
export function subscribeConsole(entry: ServerEntry, onData: OutputListener): () => void {
  if (!hasTail()) {
    // Windows has no tail. The follower does the same job in Node - see
    // file-tail for why it polls rather than watching.
    const follower = followFile(consoleLogPath(entry), 200, onData);
    return () => follower.stop();
  }

  // -n 200: seed the view with recent history on attach.
  // -F (not -f): follow by name and keep retrying if the file doesn't exist
  // yet (server not started) or gets recreated/truncated on the next start.
  const proc = spawn("tail", ["-n", "200", "-F", consoleLogPath(entry)], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.stdout.on("data", onData);
  // While the logfile is missing, `tail -F` prints "cannot open ... No such
  // file" retry chatter to stderr - swallow it so it never reaches the view.
  proc.stderr.on("data", () => undefined);
  proc.on("error", () => undefined);
  return () => void proc.kill();
}
