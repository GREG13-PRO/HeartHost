const { contextBridge, ipcRenderer } = require("electron");

// Every page this window shows gets this bridge, including dashboards on other
// machines, so nothing here is trusted by itself: the main process checks which
// page is asking before it answers (see handleFrom in main.js).

contextBridge.exposeInMainWorld("setupApi", {
  info: () => ipcRenderer.invoke("setup-info"),
  testConnection: (connection) => ipcRenderer.invoke("test-connection", connection),
  saveConnection: (connection) => ipcRenderer.invoke("save-connection", connection),
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  createLocal: (options) => ipcRenderer.invoke("create-local", options),
});

// For the panel on this machine: sign in again without a password. Answers
// false, or refuses, everywhere else.
contextBridge.exposeInMainWorld("hearthostDesktop", {
  available: () => ipcRenderer.invoke("local-available").catch(() => false),
  signIn: () => ipcRenderer.invoke("local-sign-in").catch(() => false),
});

// ------------------------------------------------------------ window buttons

/*
 * The window has no title bar of its own. The page's top bar takes that place,
 * and the buttons for the window are drawn here, over whatever is loaded: this
 * way they are there on the setup page, on the panel, on one from another
 * machine and on an error page alike.
 *
 * They live in a closed shadow root that only this script can reach. A page can
 * neither restyle them nor press them.
 *
 * macOS keeps its own three buttons, and has a menu bar for the rest.
 */
const OWN_FRAME = process.platform !== "darwin";

const glyph = (body) =>
  `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const DOT = (x) => `<circle cx="${x}" cy="8" r="0.6" fill="currentColor"/>`;
const GLYPHS = {
  menu: DOT(3.5) + DOT(8) + DOT(12.5),
  minimize: '<path d="M4 8.5h8"/>',
  maximize: '<rect x="4" y="4" width="8" height="8" rx="2"/>',
  restore: '<rect x="3.5" y="5.5" width="7" height="7" rx="1.8"/><path d="M6 3.5h4.5a2 2 0 0 1 2 2V10"/>',
  close: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
};

const STYLE = `
  :host {
    all: initial;
    position: fixed;
    top: 0;
    right: 0;
    z-index: 2147483647;
    display: flex;
    align-items: center;
    gap: 2px;
    height: var(--topbar-h, 44px);
    padding-right: 10px;
    color-scheme: inherit;
    color: var(--text, light-dark(#1b1722, #f3f1f6));
    font: 13.5px/1.4 "Onest", "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
    -webkit-app-region: no-drag;
    user-select: none;
  }
  :host([data-blurred]) > button { opacity: 0.5; }
  button { border: 0; background: transparent; color: inherit; font: inherit; cursor: default; }
  button:focus { outline: none; }
  button:focus-visible { outline: 2px solid var(--accent, #7c35f0); outline-offset: -2px; }
  .own {
    display: grid;
    place-items: center;
    width: 36px;
    height: 32px;
    padding: 0;
    border-radius: 10px;
    transition: background 140ms, color 140ms;
  }
  :host([data-blurred]) .own { opacity: 0.5; }
  .own:hover, .own[aria-expanded="true"] { background: color-mix(in srgb, currentColor 12%, transparent); }
  .own:active { background: color-mix(in srgb, currentColor 20%, transparent); }
  .own.close:hover { background: #d92d2d; color: #fff; }
  .own.close:active { background: #b71f1f; color: #fff; }
  [role="menu"] {
    position: absolute;
    top: calc(100% - 4px);
    right: 10px;
    display: grid;
    min-width: 240px;
    max-width: 340px;
    max-height: calc(100vh - 60px);
    box-sizing: border-box;
    padding: 6px;
    border: 1px solid var(--border-strong, rgba(128, 120, 140, 0.4));
    border-radius: 14px;
    background: var(--bg-elevated, light-dark(#ffffff, #232129));
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.14), 0 24px 56px rgba(0, 0, 0, 0.3);
    overflow-y: auto;
    animation: open 140ms cubic-bezier(0.2, 0, 0, 1);
  }
  [role="menu"][hidden] { display: none; }
  @keyframes open { from { opacity: 0; transform: translateY(-6px); } }
  [role="menu"] button {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 34px;
    padding: 6px 12px 6px 8px;
    border-radius: 9px;
    text-align: left;
  }
  [role="menu"] button:hover, [role="menu"] button:focus-visible {
    background: color-mix(in srgb, currentColor 9%, transparent);
  }
  [role="menu"] button span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  kbd { margin-left: auto; padding-left: 16px; font: inherit; font-size: 12px; opacity: 0.6; }
  .tick { flex: 0 0 16px; height: 16px; color: var(--accent-text, inherit); }
  .head { padding: 8px 12px 4px 8px; font-size: 12px; opacity: 0.7; }
  hr {
    width: calc(100% - 16px);
    height: 1px;
    margin: 5px 8px;
    border: 0;
    background: color-mix(in srgb, currentColor 14%, transparent);
  }
  @media (prefers-reduced-motion: reduce) {
    * { animation: none !important; transition: none !important; }
  }
`;

/** Panels up to 4.2 know nothing of this, so their top bar is made to fit. */
const FOR_OLDER_PANELS = `
  .topbar { padding-right: 176px !important; -webkit-app-region: drag; }
  .topbar a, .topbar button, .modal-panel, .palette, .tour-box { -webkit-app-region: no-drag; }
`;
/** With no top bar at all, the window still has to be movable by something. */
const PLAIN_STRIP = "position:fixed;top:0;left:0;right:0;height:32px;-webkit-app-region:drag";

function drawFrame({ strings, maximized }) {
  const host = document.createElement("hearthost-frame");
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = STYLE;
  root.append(style);

  const label = (el, key) => {
    el.innerHTML = glyph(GLYPHS[key]);
    el.title = strings[key];
    el.setAttribute("aria-label", strings[key]);
  };
  const button = (key, act) => {
    const el = document.createElement("button");
    el.className = `own ${key}`;
    el.onclick = (event) => event.isTrusted && act();
    label(el, key);
    root.append(el);
    return el;
  };
  const more = button("menu", () => (menu.hidden ? openMenu() : closeMenu()));
  more.setAttribute("aria-haspopup", "menu");
  button("minimize", () => ipcRenderer.send("frame-do", "minimize"));
  const maximize = button("maximize", () => ipcRenderer.send("frame-do", "maximize"));
  if (maximized) label(maximize, "restore");
  button("close", () => ipcRenderer.send("frame-do", "close"));

  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  root.append(menu);

  function closeMenu() {
    menu.hidden = true;
    more.setAttribute("aria-expanded", "false");
  }

  function row(item) {
    if (item.kind === "line") return document.createElement("hr");
    const el = document.createElement(item.kind === "head" ? "div" : "button");
    // Names of saved places are typed by people: text, never markup.
    if (item.kind === "head") {
      el.className = "head";
      el.textContent = item.label;
      return el;
    }
    const tick = document.createElement("div");
    tick.className = "tick";
    if (item.checked) tick.innerHTML = glyph('<path d="M3.5 8.5l3 3 6-7"/>');
    const text = document.createElement("span");
    text.textContent = item.label;
    el.append(tick, text);
    if (item.key) el.append(Object.assign(document.createElement("kbd"), { textContent: item.key }));
    el.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemradio");
    if (item.checked !== undefined) el.setAttribute("aria-checked", String(item.checked));
    el.onclick = (event) => {
      if (!event.isTrusted) return;
      closeMenu();
      ipcRenderer.send("frame-menu-pick", item.id);
    };
    return el;
  }

  async function openMenu() {
    menu.replaceChildren(...(await ipcRenderer.invoke("frame-menu")).map(row));
    menu.hidden = false;
    more.setAttribute("aria-expanded", "true");
    menu.querySelector("button")?.focus();
  }

  menu.onkeydown = (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const rows = [...menu.querySelectorAll("button")];
    rows[(rows.indexOf(root.activeElement) + step + rows.length) % rows.length].focus();
  };
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || menu.hidden) return;
      event.stopPropagation();
      closeMenu();
      more.focus();
    },
    true
  );
  window.addEventListener("pointerdown", (event) => event.target !== host && closeMenu(), true);
  window.addEventListener("blur", closeMenu);

  ipcRenderer.on("frame-state", (_event, state) => {
    label(maximize, state.maximized ? "restore" : "maximize");
    host.toggleAttribute("data-blurred", !state.focused);
  });

  if (!document.querySelector('meta[name="hearthost-frame"]')) {
    const fit = document.createElement("style");
    fit.textContent = FOR_OLDER_PANELS;
    document.documentElement.append(fit);
    if (!document.querySelector("#app")) {
      const strip = document.createElement("div");
      strip.style.cssText = PLAIN_STRIP;
      document.documentElement.append(strip);
    }
  }
  // Last in the document, because a later area wins over an earlier one when
  // the window works out where it can be dragged.
  document.documentElement.append(host);
}

/** Said before the first paint, so the page can leave room from the start. */
function markFrame() {
  document.documentElement.dataset.frame = OWN_FRAME ? "own" : "mac";
}
if (document.documentElement) markFrame();
else {
  new MutationObserver((_changes, observer) => {
    if (!document.documentElement) return;
    observer.disconnect();
    markFrame();
  }).observe(document, { childList: true });
}

if (OWN_FRAME) {
  const info = ipcRenderer.invoke("frame-info");
  window.addEventListener("DOMContentLoaded", () => void info.then(drawFrame));
}
