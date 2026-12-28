const { BrowserWindow, nativeTheme } = require("electron");
const path = require("node:path");

/**
 * A question in a small window of our own, in place of the system's message box.
 *
 * The page gets its words in its address and answers by moving to #1, #2 and so
 * on, so it needs no bridge into the app and none is given to it.
 */

const WIDTH = 460;

/**
 * Resolves to the index of the pressed button. The first one is the suggested
 * answer; closing the window or Escape means the last one.
 */
function ask({ parent, title, detail = "", buttons = ["OK"] }) {
  // A window attached to one that is hidden in the tray would be hidden too.
  const owner = parent && !parent.isDestroyed() && parent.isVisible() && !parent.isMinimized() ? parent : undefined;
  const win = new BrowserWindow({
    width: WIDTH,
    height: 220,
    parent: owner,
    modal: Boolean(owner),
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#232129" : "#ffffff",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  return new Promise((resolve) => {
    let answer = buttons.length - 1;
    win.webContents.on("did-navigate-in-page", (_event, url) => {
      const picked = Number(new URL(url).hash.slice(1));
      if (picked >= 1 && picked <= buttons.length) answer = picked - 1;
      win.close();
    });
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.on("closed", () => {
      // On Windows the owner would otherwise end up behind other programs.
      if (owner && !owner.isDestroyed()) owner.focus();
      resolve(answer);
    });
    win
      .loadFile(path.join(__dirname, "ask.html"), { query: { title, detail, buttons: JSON.stringify(buttons) } })
      // As tall as what it says, in whichever language.
      .then(() => win.webContents.executeJavaScript("document.fonts.ready.then(() => document.body.offsetHeight)"))
      .then((height) => {
        win.setContentSize(WIDTH, Math.min(Math.ceil(height), 640));
        if (owner) {
          const at = owner.getBounds();
          const { height: own } = win.getBounds();
          win.setPosition(Math.round(at.x + (at.width - WIDTH) / 2), Math.round(at.y + (at.height - own) / 2));
        } else win.center();
        win.show();
      })
      // Without a page there is nothing to press; that counts as closing it.
      .catch(() => !win.isDestroyed() && win.close());
  });
}

/**
 * A small window that says how far something is. `set` takes 0 to 1;
 * `cancelled` is called when the person has had enough of it.
 */
function showProgress({ parent, title, detail, cancel, cancelled }) {
  const owner = parent && !parent.isDestroyed() && parent.isVisible() && !parent.isMinimized() ? parent : undefined;
  const win = new BrowserWindow({
    width: WIDTH,
    height: 210,
    parent: owner,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#232129" : "#ffffff",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  let done = false;
  let last = -1;
  win.webContents.on("did-navigate-in-page", () => win.close());
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.on("closed", () => !done && cancelled());
  win
    .loadFile(path.join(__dirname, "progress.html"), { query: { title, detail, cancel } })
    .then(() => win.show())
    .catch(() => {});
  return {
    set(part) {
      const percent = Math.floor(Math.min(1, part) * 100);
      if (percent === last || win.isDestroyed()) return;
      last = percent;
      win.setProgressBar(part);
      win.webContents.executeJavaScript(`show(${percent})`).catch(() => {});
    },
    close() {
      done = true;
      if (!win.isDestroyed()) win.close();
    },
  };
}

module.exports = { ask, showProgress };
