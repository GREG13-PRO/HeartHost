const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeTheme,
  Notification,
  Tray,
  shell,
  dialog,
  session,
  powerMonitor,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const profiles = require("./profiles");
const monitor = require("./monitor");
const updater = require("./updater");
const localServer = require("./local-server");
const strings = require("./strings");
const { ask } = require("./ask");
const { t } = strings;

/**
 * Hearthost on the desktop: a server panel for this machine, or a window onto
 * one running somewhere else.
 *
 * On this machine the app starts the backend itself and signs in by itself, so
 * there is nothing to install and no password to invent. For another machine it
 * only shows the address it was given, and whoever is there asks for a login.
 */

// Up to 3.x the app was called Minecraft Dashboard and kept its settings in
// this folder. Pinned, so the new name does not start everyone from nothing.
if (!app.commandLine.hasSwitch("user-data-dir")) {
  app.setPath("userData", path.join(app.getPath("appData"), "mc-dashboard-desktop"));
}

const SETUP_PAGE = path.join(__dirname, "setup.html");
const CLOSING_PAGE = path.join(__dirname, "closing.html");
/** Sessions last twelve hours; this keeps an app that is left open signed in. */
const SIGN_IN_EVERY_MS = 6 * 60 * 60 * 1000;

let win = null;
let tray = null;
/** "no" until someone quits, "asking" while they decide, "yes" once it is safe. */
let quitting = "no";

const isLocal = (profile) => Boolean(profile) && `http://${profile.host}:${profile.port}` === localServer.origin();

function baseUrl(profile) {
  return profile ? `http://${profile.host}:${profile.port}` : null;
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function openExternally(url) {
  // Links come from pages that show text other people wrote. Only the web is
  // opened; anything else could start a program.
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    title: "Hearthost",
    // For the taskbar, also when the program file has no icon of its own.
    icon: path.join(__dirname, "build", "icon.png"),
    // No title bar: the page's own top bar is the top of the window. macOS keeps
    // its three buttons over it, everywhere else preload.js draws ours.
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 17 } }
      : { titleBarStyle: "hidden", autoHideMenuBar: true }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0f0e12" : "#e9e7ee",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.once("ready-to-show", () => win.show());

  const sendFrameState = () =>
    win.webContents.send("frame-state", { maximized: win.isMaximized(), focused: win.isFocused() });
  for (const change of ["maximize", "unmaximize", "focus", "blur"]) win.on(change, sendFrameState);

  // Project links belong in the real browser, not in a window with no
  // navigation controls.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: "deny" };
  });

  // -3 is a load that was replaced by another one, which is not a failure.
  win.webContents.on("did-fail-load", (_event, code, _text, url, isMainFrame) => {
    const active = profiles.activeProfile(app);
    if (isMainFrame && code !== -3 && active && url.startsWith(baseUrl(active))) showConnectionError(active);
  });

  // Closing hides to the tray instead of quitting: the servers keep running,
  // and so do the notifications.
  win.on("close", (event) => {
    if (quitting === "yes") return;
    event.preventDefault();
    win.hide();
    explainHiding();
  });

  // Windows is logging off or shutting down, and will not wait for a question.
  win.on("session-end", () => localServer.requestStop());

  if (localServer.isConfigured()) {
    void openLocal();
    return;
  }
  const active = profiles.activeProfile(app);
  if (active) openProfile(active);
  else showSetup();
}

/** Said once: a window that vanishes while the program runs on is a surprise. */
function explainHiding() {
  const marker = path.join(app.getPath("userData"), "hiding-explained");
  if (!Notification.isSupported() || fs.existsSync(marker)) return;
  fs.writeFileSync(marker, "");
  const note = new Notification({ title: t("hidden_title"), body: t("hidden_text") });
  note.on("click", showWindow);
  note.show();
}

async function startLocal() {
  const config = await localServer.start();
  await localServer.signIn(session.defaultSession).catch(() => false);
  return profiles.setLocal(app, { name: t("my_server"), port: config.port });
}

async function openLocal() {
  try {
    loadDashboard(await startLocal());
  } catch (err) {
    showSetup();
    void ask({ parent: win, title: t("start_failed"), detail: String(err?.message ?? err) });
  }
}

function openProfile(profile) {
  if (isLocal(profile)) void openLocal();
  else loadDashboard(profile);
}

function loadDashboard(profile) {
  win.loadURL(baseUrl(profile)).catch(() => {
    // Reported by did-fail-load.
  });
  monitor.resetBaseline();
  monitor.start(session.defaultSession, () => baseUrl(profiles.activeProfile(app)));
  buildMenu();
}

function showSetup() {
  win.loadFile(SETUP_PAGE);
}

function showConnectionError(profile) {
  if (quitting !== "no") return;
  void ask({
    parent: win,
    title: t("load_failed"),
    detail: `${t("load_failed_text", { url: baseUrl(profile) })}\n${t("load_failed_hint")}`,
    buttons: [t("retry"), t("change_address")],
  }).then((pressed) => (pressed === 0 ? openProfile(profile) : showSetup()));
}

// ------------------------------------------------------------ page requests

/**
 * Registers a call that only one of our own pages may make.
 *
 * The same window shows dashboards from other machines, and those pages get
 * the same bridge. Without this check a remote one could ask this app to set up
 * a server here or to sign it in.
 */
function handleFrom(allowed, channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    const url = event.senderFrame?.url ?? "";
    if (!allowed(url)) throw new Error("Not allowed from this page.");
    return handler(...args);
  });
}

const fromSetup = (url) => {
  // Compared as paths: as an address the same one can be spelled in two ways.
  try {
    return fileURLToPath(url.split(/[?#]/)[0]) === SETUP_PAGE;
  } catch {
    return false;
  }
};
const fromLocalPanel = (url) => {
  const origin = localServer.origin();
  return origin !== null && url.startsWith(`${origin}/`);
};

// Validated in the main process: the setup page has no network privileges of
// its own, and this doubles as the "is anything actually there" check.
handleFrom(fromSetup, "test-connection", async ({ host, port }) => {
  try {
    const res = await fetch(`http://${host}:${port}/api/auth/status`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    await res.json();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.name === "TimeoutError" ? t("timeout") : t("unreachable") };
  }
});

handleFrom(fromSetup, "save-connection", (connection) => {
  openProfile(profiles.upsert(app, connection));
  return { ok: true };
});

handleFrom(fromSetup, "pick-folder", async () => {
  const result = await dialog.showOpenDialog(win, {
    title: t("folder"),
    properties: ["openDirectory", "createDirectory"],
  });
  return result.canceled ? null : result.filePaths[0];
});

handleFrom(fromSetup, "create-local", async (options) => {
  // Already set up: the button means "take me there", not "start over".
  const isNew = !localServer.isConfigured();
  if (isNew) await localServer.configure(options ?? {});
  try {
    loadDashboard(await startLocal());
  } catch (err) {
    // A half-configured local server would try to start again on every launch
    // and fail the same way, so the configuration goes with the failure.
    await localServer.stop();
    if (isNew) localServer.clearConfig();
    throw err;
  }
  return { ok: true };
});

handleFrom(fromSetup, "setup-info", () => {
  const active = profiles.activeProfile(app);
  return {
    strings: strings.all(),
    defaultFolder: localServer.defaultDataDir(),
    configured: localServer.isConfigured(),
    // Only an address typed in earlier is worth offering again.
    connection: active && !isLocal(active) ? active : null,
  };
});

handleFrom(fromLocalPanel, "local-available", () => localServer.canSignIn());
handleFrom(fromLocalPanel, "local-sign-in", () => localServer.signIn(session.defaultSession));

// ------------------------------------------------------------ window buttons

/** Only the window's own page, and not a frame that somebody put inside it. */
const fromWindow = (event) => event.sender === win?.webContents && event.senderFrame === win.webContents.mainFrame;

ipcMain.handle("frame-info", (event) => {
  if (!fromWindow(event)) throw new Error("Not allowed from this page.");
  const { menu, minimize, maximize, restore, close } = strings.all();
  return { strings: { menu, minimize, maximize, restore, close }, maximized: win.isMaximized() };
});

ipcMain.on("frame-do", (event, what) => {
  if (!fromWindow(event)) return;
  if (what === "minimize") win.minimize();
  else if (what === "maximize") win.isMaximized() ? win.unmaximize() : win.maximize();
  else if (what === "close") win.close();
});

/** What the menu that is open now does, by the number each row was sent with. */
let frameActions = [];

ipcMain.handle("frame-menu", (event) => {
  if (!fromWindow(event)) throw new Error("Not allowed from this page.");
  const active = profiles.activeProfile(app);
  const rows = [
    { kind: "head", label: t("places") },
    ...profileItems().map(({ label, checked, click }) => (click ? { label, checked, click } : { kind: "head", label })),
    { label: t("add_place"), click: showSetup },
    ...(active && !isLocal(active) ? [{ label: t("remove_place"), click: removeActivePlace }] : []),
    { kind: "line" },
    { label: t("reload"), key: "Ctrl+R", click: reloadActive },
    { label: t("updates"), click: () => updater.checkForUpdates(true, win) },
    { kind: "line" },
    { label: t("quit"), key: "Ctrl+Q", click: () => app.quit() },
  ];
  frameActions = rows.map((row) => row.click);
  return rows.map(({ click, ...row }, id) => ({ ...row, id }));
});

ipcMain.on("frame-menu-pick", (event, id) => {
  if (fromWindow(event)) frameActions[id]?.();
});

// ------------------------------------------------------------- tray and menu

function removeActivePlace() {
  profiles.remove(app, profiles.activeProfile(app).id);
  const next = profiles.activeProfile(app);
  if (next) openProfile(next);
  else showSetup();
}

function reloadActive() {
  const profile = profiles.activeProfile(app);
  if (profile) openProfile(profile);
}

function buildTray() {
  tray = new Tray(monitor.statusIcon(monitor.COLORS.unknown));
  tray.setToolTip("Hearthost");
  renderTrayMenu(null);

  monitor.onUpdate((snapshot) => {
    const running = snapshot.servers.filter((s) => s.running);
    const color = !snapshot.reachable
      ? monitor.COLORS.offline
      : running.length > 0
        ? monitor.COLORS.online
        : monitor.COLORS.unknown;
    tray.setImage(monitor.statusIcon(color));

    const players = running.reduce((sum, s) => sum + (s.players?.online ?? 0), 0);
    tray.setToolTip(
      `Hearthost — ${snapshot.reachable ? t("tray_running", { count: running.length, players }) : t("offline")}`
    );
    renderTrayMenu(snapshot);
  });

  tray.on("click", showWindow);
}

function profileItems() {
  const state = profiles.read(app);
  if (state.profiles.length === 0) return [{ label: t("no_places"), enabled: false }];
  return state.profiles.map((p) => ({
    label: isLocal(p) ? t("my_server") : `${p.name} (${p.host}:${p.port})`,
    type: "radio",
    checked: p.id === state.activeId,
    click: () => {
      const profile = profiles.setActive(app, p.id);
      if (profile) openProfile(profile);
      showWindow();
    },
  }));
}

function renderTrayMenu(snapshot) {
  const serverItems = (snapshot?.servers ?? []).map((s) => ({
    label: `${s.running ? "●" : "○"}  ${s.name}${
      s.running && s.players ? ` — ${s.players.online}/${s.players.max}` : ""
    }`,
    enabled: false,
  }));

  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t("open"), click: showWindow },
      { type: "separator" },
      ...(serverItems.length > 0 ? serverItems : [{ label: t("no_data"), enabled: false }]),
      { type: "separator" },
      { label: t("places"), submenu: profileItems() },
      {
        label: t("add_place"),
        click: () => {
          showWindow();
          showSetup();
        },
      },
      { type: "separator" },
      { label: t("updates"), click: () => updater.checkForUpdates(true, win) },
      { label: t("quit"), click: () => app.quit() },
    ])
  );
}

function buildMenu() {
  const active = profiles.activeProfile(app);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      {
        label: t("connection"),
        submenu: [
          { label: t("places"), submenu: profileItems() },
          { label: t("add_place"), click: showSetup },
          {
            label: t("remove_place"),
            // This machine's own panel is not a bookmark to be thrown away.
            enabled: Boolean(active) && !isLocal(active),
            click: removeActivePlace,
          },
          { type: "separator" },
          {
            label: t("reload"),
            accelerator: "CmdOrCtrl+R",
            click: reloadActive,
          },
          { label: t("updates"), click: () => updater.checkForUpdates(true, win) },
          { type: "separator" },
          { label: t("quit"), accelerator: "CmdOrCtrl+Q", click: () => app.quit() },
        ],
      },
      { role: "editMenu" },
      {
        label: t("view"),
        submenu: [
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
          { role: "toggleDevTools" },
        ],
      },
      { role: "windowMenu" },
    ])
  );
}

// ----------------------------------------------------------------- lifecycle

async function quitSafely() {
  const names = await localServer.runningServers();
  if (names.length > 0) {
    showWindow();
    const pressed = await ask({
      parent: win,
      title: t("quit_question"),
      detail: t("quit_detail", { names: names.join(", ") }),
      buttons: [t("quit_yes"), t("cancel")],
    });
    if (pressed !== 0) {
      quitting = "no";
      updater.forget();
      return;
    }
    win.loadFile(CLOSING_PAGE, { query: { title: t("closing"), text: t("closing_text") } });
  }
  monitor.stop();
  await localServer.stop();
  quitting = "yes";
  app.quit();
}

app.on("before-quit", (event) => {
  if (quitting === "yes") return;
  if (!localServer.isRunning()) {
    quitting = "yes";
    monitor.stop();
    return;
  }
  // The servers are children of this app. Leaving straight away would cut them
  // off in the middle of whatever they were writing.
  event.preventDefault();
  if (quitting === "asking") return;
  quitting = "asking";
  void quitSafely();
});

// By now the servers have stopped, so a downloaded update may take over.
app.on("will-quit", () => updater.startInstaller());

// Never quits on window close: the tray is the app's resting state.
app.on("window-all-closed", () => {});

// A second copy would start a second backend over the same worlds. Opening the
// app again means "show me the one that is running".
if (!app.requestSingleInstanceLock() || process.argv.includes("--quit-for-update")) {
  app.exit(0);
} else {
  app.on("second-instance", (_event, argv) => {
    // The installer asks this way; the question about running servers still comes.
    if (argv.includes("--quit-for-update")) app.quit();
    else showWindow();
  });

  app.whenReady().then(() => {
    strings.setLocale(app.getLocale());
    // Ties notifications to the installed shortcut, so they carry its name.
    app.setAppUserModelId("hu.mcdashboard.desktop");
    buildMenu();
    createWindow();
    buildTray();
    updater.tidy();
    updater.checkForUpdates(false, win);

    const renew = () => void localServer.signIn(session.defaultSession).catch(() => false);
    setInterval(renew, SIGN_IN_EVERY_MS);
    powerMonitor.on("resume", renew);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showWindow();
    });
  });
}
