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
