import { api } from "./api";
import { applyDisplayPreferences } from "./lib/display";
import { applyLanguage } from "./lib/i18n";
import { setCurrentUser } from "./auth-state";
import { renderLoginView } from "./views/LoginView";
import { renderDashboard } from "./views/DashboardView";

const app = document.getElementById("app")!;
let disposeCurrent: (() => void) | null = null;

function showLogin() {
  disposeCurrent?.();
  disposeCurrent = null;
  location.hash = "";
  renderLoginView(app, showDashboard);
}

function showDashboard() {
  disposeCurrent?.();
  disposeCurrent = renderDashboard(app, showLogin);
}

/**
 * What the desktop app offers its own panel; absent in a browser, and unusable
 * from a panel on another machine.
 */
declare global {
  interface Window {
    hearthostDesktop?: { signIn: () => Promise<boolean>; available: () => Promise<boolean> };
  }
}

async function currentSession() {
  const status = await api.authStatus();
  if (status.authenticated || !(await window.hearthostDesktop?.signIn())) return status;
  return api.authStatus();
}

async function boot() {
  // Before the first render so nothing paints at the wrong size.
  applyDisplayPreferences();
  applyLanguage();
  try {
    const { authenticated, user } = await currentSession();
    if (authenticated && user) {
      setCurrentUser(user);
      showDashboard();
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
}

void boot();

// Registered after the app is up rather than on load: the worker only serves
// the shell when offline, so nothing on screen waits for it.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      // No worker means no offline shell; everything else works unchanged.
    });
  });
}
