/**
 * How far an installation has got.
 *
 * Installing is one long request, and a first server fetches a hundred
 * megabytes during it. Without this the only thing on screen is a button that
 * says "installing" for a minute, which looks exactly like a program that hung.
 *
 * The browser picks the id and asks about it while its own request is open.
 */

export type InstallPhase = "java" | "server" | "configure";

export type ReportProgress = (
  phase: InstallPhase,
  receivedBytes?: number,
  totalBytes?: number | null
) => void;

export interface InstallProgress {
  phase: InstallPhase;
  receivedBytes: number;
  totalBytes: number | null;
}

const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const current = new Map<string, InstallProgress>();

/** A reporter for this id, and a no-op one when the caller did not ask. */
export function trackInstall(id: unknown): { report: ReportProgress; done: () => void } {
  if (typeof id !== "string" || !ID_RE.test(id)) {
    return { report: () => undefined, done: () => undefined };
  }
  return {
    report: (phase, receivedBytes = 0, totalBytes = null) => {
      current.set(id, { phase, receivedBytes, totalBytes });
    },
    done: () => void current.delete(id),
  };
}

export function installProgress(id: string): InstallProgress | null {
  return current.get(id) ?? null;
}
