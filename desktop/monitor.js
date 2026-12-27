const path = require("node:path");
const { Notification, nativeImage } = require("electron");
const { t } = require("./strings");

/**
 * Polls the active server's dashboard API in the background so the tray icon
 * and native notifications work while the window is closed or hidden.
 *
 * It reuses the session cookie the window already has: the app never handles
 * credentials itself, so if nobody has logged in yet the poll simply gets a
 * 401 and reports "unknown" rather than prompting.
 */

const POLL_MS = 20_000;

let timer = null;
let listeners = [];
// Previous snapshot per server id, so notifications fire on transitions only -
// otherwise every poll would re-announce a server that is merely still down.
let previous = new Map();
let firstPoll = true;

function onUpdate(handler) {
  listeners.push(handler);
  return () => {
    listeners = listeners.filter((l) => l !== handler);
  };
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  new Notification({ title, body, silent: false }).show();
}

function publish(snapshot) {
  for (const l of listeners) l(snapshot);
  return snapshot;
}

async function poll(session, baseUrl) {
  if (!baseUrl) return null;
  let servers;
  try {
    const cookies = await session.cookies.get({ url: baseUrl });
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const res = await fetch(`${baseUrl}/api/servers`, {
      headers: cookieHeader ? { Cookie: cookieHeader } : {},
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return publish({ reachable: res.status === 401, authed: res.status !== 401, servers: [] });
    ({ servers } = await res.json());
  } catch {
    return publish({ reachable: false, authed: false, servers: [] });
  }

  const snapshot = { reachable: true, authed: true, servers };

  // The first poll after launch establishes a baseline; announcing everything
  // it happens to find would mean a burst of notifications at startup.
  if (!firstPoll) {
    for (const s of servers) {
      const before = previous.get(s.id);
      if (!before) continue;
      if (before.running && !s.running && !s.asleep) {
        notify(t("server_down"), t("server_down_text", { name: s.name }));
      }
      const beforeNames = before.players?.names ?? [];
      const nowNames = s.players?.names ?? [];
      for (const name of nowNames) {
        if (!beforeNames.includes(name)) notify(t("joined"), `${name} · ${s.name}`);
      }
    }
  }
  firstPoll = false;
  previous = new Map(servers.map((s) => [s.id, s]));

  return publish(snapshot);
}

function start(session, getBaseUrl) {
  stop();
  const tick = () => void poll(session, getBaseUrl());
  tick();
  timer = setInterval(tick, POLL_MS);
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Resets the baseline, so switching profiles does not announce the new
 * server's existing players as fresh joins. */
function resetBaseline() {
  previous = new Map();
  firstPoll = true;
}

/**
 * The app's own icon with a coloured dot in its corner for the status.
 *
 * Put together here for each size a screen may ask for, because the dot changes
 * and has to stay a clean circle. A ring around it is left clear, so that it
 * stands out from the icon on a light and on a dark taskbar alike.
 */
function statusIcon(color) {
  const logo = nativeImage.createFromPath(path.join(__dirname, "build", "tray.png"));
  const icon = nativeImage.createEmpty();
  const [r, g, b] = color;
  for (const scaleFactor of [1, 1.25, 1.5, 2, 3]) {
    const size = 16 * scaleFactor;
    const canvas = Buffer.from(logo.resize({ width: size, height: size, quality: "best" }).toBitmap());
    const radius = size * 0.23;
    const center = size - radius - 0.5;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x - center, y - center);
        const dot = Math.min(1, Math.max(0, radius + 0.5 - d));
        const logoLeft = Math.min(1, Math.max(0, d - radius - size * 0.07 + 0.5));
        const i = (y * size + x) * 4;
        // Colours are stored multiplied by how solid they are.
        for (const [at, value] of [b, g, r, 255].entries()) {
          canvas[i + at] = Math.round(canvas[i + at] * logoLeft + value * dot);
        }
      }
    }
    icon.addRepresentation({ scaleFactor, width: size, height: size, buffer: canvas });
  }
  return icon;
}

const COLORS = {
  online: [52, 199, 89],
  offline: [255, 59, 48],
  unknown: [142, 142, 147],
};

module.exports = { start, stop, onUpdate, resetBaseline, statusIcon, COLORS, notify };
