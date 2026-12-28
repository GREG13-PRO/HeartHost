const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { app, shell } = require("electron");
const profiles = require("./profiles");
const { ask, showProgress } = require("./ask");
const { t } = require("./strings");

/**
 * Update check, against the dashboard first and GitHub as a fallback.
 *
 * The dashboard this app is connected to usually has the installer already, on
 * the same network, so it is asked first.
 *
 * Deliberately *not* electron-updater: that installs silently in the
 * background, which needs signed builds to be safe, and these are unsigned
 * (no Apple Developer ID, no Windows certificate). So nothing happens without
 * a press of "Update now". What that fetches comes from this project's own
 * release on GitHub over HTTPS, never from a dashboard on the network, and is
 * only started when it matches the checksum GitHub gives for it. Elsewhere
 * than on Windows the press opens the download page.
 */

const RELEASES_API = "https://api.github.com/repos/GREG13-PRO/HeartHost/releases/latest";
const DOWNLOADS = "https://github.com/GREG13-PRO/HeartHost/releases/download/";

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

/** The newest release as GitHub tells it. */
async function release() {
  const res = await fetch(RELEASES_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "hearthost-desktop" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * The installer this copy can fetch and start by itself, or null. Only what
 * GitHub has a checksum for, and only for an app that was installed: one run
 * from a folder has nothing to update.
 */
function installerIn(found) {
  if (process.platform !== "win32" || !app.isPackaged) return null;
  if (!fs.existsSync(path.join(path.dirname(process.execPath), "Uninstall Hearthost.exe"))) return null;
  const asset = found.assets?.find(({ name }) => /^Hearthost[. ]Setup[. ][\d.]+\.exe$/.test(name));
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? "")?.[1];
  if (!sha256 || !asset.browser_download_url.startsWith(DOWNLOADS)) return null;
  return { url: asset.browser_download_url, size: asset.size, sha256 };
}

const updateDir = () => path.join(app.getPath("userData"), "update");

/** Resolves to the file, or to null when the person stopped it. */
async function download({ url, size, sha256 }, version, parent) {
  fs.rmSync(updateDir(), { recursive: true, force: true });
  fs.mkdirSync(updateDir(), { recursive: true });
  const file = path.join(updateDir(), `Hearthost Setup ${version.replace(/[^\d.]/g, "")}.exe`);
  const stop = new AbortController();
  const progress = showProgress({
    parent,
    title: t("update_getting"),
    detail: t("update_getting_text"),
    cancel: t("cancel"),
    cancelled: () => stop.abort(),
  });
  const out = await fs.promises.open(file, "w");
  try {
    const res = await fetch(url, { headers: { "User-Agent": "hearthost-desktop" }, signal: stop.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const hash = createHash("sha256");
    let got = 0;
    for await (const chunk of res.body) {
      got += chunk.length;
      if (got > size) break;
      hash.update(chunk);
      await out.write(chunk);
      progress.set(got / size);
    }
    if (got !== size || hash.digest("hex") !== sha256) throw new Error(t("update_bad"));
    return file;
  } catch (err) {
    await out.close();
    tidy();
    if (stop.signal.aborted) return null;
    throw err;
  } finally {
    await out.close();
    progress.close();
  }
}

let busy = false;
/** The checked installer, waiting for the app to be gone. */
let ready = null;

async function updateNow(installer, version, page, parent) {
  if (busy) return;
  busy = true;
  try {
    ready = await download(installer, version, parent);
    // The usual way out: it asks about running servers and saves their worlds.
    if (ready) app.quit();
  } catch (err) {
    const pressed = await ask({
      parent,
      title: t("update_failed_title"),
      detail: String(err?.message ?? err),
      buttons: [t("update_by_hand"), t("later")],
    });
    if (pressed === 0) shell.openExternal(page);
  } finally {
    busy = false;
  }
}

/** The person chose to keep the servers running, so the update waits as well. */
function forget() {
  ready = null;
}

/** Called when nothing can stop the app from closing any more. */
function startInstaller() {
  if (!ready) return;
  spawn(ready, ["--update"], { detached: true, stdio: "ignore" }).unref();
  ready = null;
}

/** What an earlier update, or one that failed, left behind. */
function tidy() {
  fs.rm(updateDir(), { recursive: true, force: true }, () => {});
}

async function offer({ version, url, installer }, parent) {
  const pressed = await ask({
    parent,
    title: t("update_message", { version }),
    detail: t("update_detail", { version: app.getVersion() }),
    buttons: [installer ? t("update_now") : t("download"), t("later")],
  });
  if (pressed !== 0) return;
  if (installer) await updateNow(installer, version, url, parent);
  else shell.openExternal(url);
}

/** The newest version on offer: { version, url, installer }. Throws when nobody answers. */
async function newest() {
  const published = await fromDashboard();
  const found = await release().catch((err) => {
    if (!published) throw err;
    return null;
  });
  const version = String(found?.tag_name ?? "").replace(/^v/, "");
  if (!found || (published && isNewer(published.version, version))) return published;
  const installer = installerIn(found);
  return published && !installer ? published : { version, url: found.html_url, installer };
}

/** Only an update is worth interrupting for, unless the user asked. */
async function checkForUpdates(interactive, parent) {
  let found;
  try {
    found = await newest();
  } catch (err) {
    if (interactive) await ask({ parent, title: t("update_failed"), detail: String(err?.message ?? err) });
    return;
  }
  if (isNewer(found.version, app.getVersion())) await offer(found, parent);
  else if (interactive) {
    await ask({ parent, title: t("latest"), detail: t("update_detail", { version: app.getVersion() }) });
  }
}

module.exports = { checkForUpdates, isNewer, forget, startInstaller, tidy };
