const { app, dialog, shell } = require("electron");
const profiles = require("./profiles");
const { t } = require("./strings");

/**
 * Update check, against the dashboard first and GitHub as a fallback.
 *
 * The dashboard this app is connected to usually has the installer already, on
 * the same network, so it is asked first.
 *
 * Deliberately *not* electron-updater: that installs silently in the
 * background, which needs signed builds to be safe, and these are unsigned
 * (no Apple Developer ID, no Windows certificate). Telling the user a newer
 * version exists and opening the download is the honest version of this until
 * there are certificates to sign with.
 */

const RELEASES_API = "https://api.github.com/repos/GREG13-PRO/mc-dashboard/releases/latest";

/** Which published build this machine can actually install. */
function platformKey() {
  if (process.platform === "win32") return "windows";
  if (process.platform === "darwin") return process.arch === "arm64" ? "mac-arm64" : "mac-x64";
  return null;
}

async function fromDashboard() {
  const profile = profiles.activeProfile(app);
  const key = platformKey();
  if (!profile || !key) return null;
  const base = `http://${profile.host}:${profile.port}`;
  try {
    const res = await fetch(`${base}/api/app/platform/${key}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const build = await res.json();
    return { version: build.version, url: `${base}${build.url}` };
  } catch {
    // An unreachable dashboard is the normal state when working away from the
    // server; it is not worth interrupting anyone over.
    return null;
  }
}

function parseVersion(tag) {
  return (tag || "")
    .replace(/^v/, "")
    .split(".")
    .map((n) => Number(n) || 0);
}

function isNewer(remote, local) {
  const a = parseVersion(remote);
  const b = parseVersion(local);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

async function offer(version, url) {
  const { response } = await dialog.showMessageBox({
    type: "info",
    title: t("update_title"),
    message: t("update_message", { version }),
    detail: t("update_detail", { version: app.getVersion() }),
    buttons: [t("download"), t("later")],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) shell.openExternal(url);
}

/** The newest version on offer: { version, url }. Throws when nobody answers. */
async function newest() {
  const published = await fromDashboard();
  if (published) return published;
  const res = await fetch(RELEASES_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "hearthost-desktop" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const release = await res.json();
  return { version: String(release.tag_name).replace(/^v/, ""), url: release.html_url };
}

/** Only an update is worth interrupting for, unless the user asked. */
async function checkForUpdates(interactive) {
  let found;
  try {
    found = await newest();
  } catch (err) {
    if (interactive) {
      dialog.showMessageBox({
        type: "info",
        title: "Hearthost",
        message: t("update_failed"),
        detail: String(err?.message ?? err),
      });
    }
    return;
  }
  if (isNewer(found.version, app.getVersion())) {
    await offer(found.version, found.url);
  } else if (interactive) {
    dialog.showMessageBox({
      type: "info",
      title: "Hearthost",
      message: t("latest"),
      detail: t("update_detail", { version: app.getVersion() }),
    });
  }
}

module.exports = { checkForUpdates, isNewer };
