import { api, ApiError } from "../api";
import { escapeHtml } from "../lib/escape";
import { t, type LocaleKey } from "../lib/i18n";
import { addressRow, copyOnClick } from "./InvitePanel";
import { showToast } from "./Toast";
import type { ValheimAccess, ValheimPreset } from "../types";

const POLL_MS = 3000;

const PRESET_LABEL: Record<ValheimPreset, LocaleKey> = {
  casual: "vh_casual",
  easy: "vh_easy",
  normal: "vh_normal",
  hard: "vh_hard",
  hardcore: "vh_hardcore",
};

export const presetOptions = (presets: ValheimPreset[], chosen: ValheimPreset): string =>
  presets
    .map(
      (preset) =>
        `<option value="${preset}" ${preset === chosen ? "selected" : ""}>${escapeHtml(t(PRESET_LABEL[preset]))}</option>`
    )
    .join("");

/**
 * How friends get in: a code and a password, and where to type them.
 *
 * There is no address to hand out and no router to open, because the game
 * carries the connection itself. The price is that it picks a new code whenever
 * the server starts, so this keeps asking for as long as it is on screen.
 */
export function renderValheimInvite(root: HTMLElement, serverId: string): () => void {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let drawn = "";

  root.innerHTML = `
    <div class="inv">
      <section class="inv-card">
        <h3>${escapeHtml(t("vh_invite"))}</h3>
        <div id="vh-access" class="vh-access"><p class="inv-note">${escapeHtml(t("betoltes"))}</p></div>
        <p class="inv-note">${escapeHtml(t("vh_how"))}</p>
        <p class="inv-note">${escapeHtml(t("vh_code_changes"))}</p>
      </section>
    </div>`;
  const box = root.querySelector<HTMLElement>("#vh-access")!;
  copyOnClick(root.querySelector<HTMLElement>(".inv")!);

  function draw(access: ValheimAccess) {
    const key = JSON.stringify([access.running, access.joinCode, access.password]);
    if (key === drawn) return;
    drawn = key;
    const code = access.joinCode
      ? addressRow(t("vh_code"), access.joinCode)
      : access.running
        ? `<p class="inv-wait"><span class="spinner"></span>${escapeHtml(t("vh_code_waiting"))}</p>`
        : `<p>${escapeHtml(t("vh_code_stopped"))}</p>`;
    box.innerHTML = code + addressRow(t("jelszo"), access.password);
  }

  async function poll() {
    try {
      const access = await api.getValheim(serverId);
      if (!disposed) draw(access);
    } catch (err) {
      if (!disposed && drawn === "") {
        box.innerHTML = `<p class="error-text">${escapeHtml(err instanceof ApiError ? err.message : t("nem_sikerult"))}</p>`;
      }
    }
    if (!disposed) timer = setTimeout(() => void poll(), POLL_MS);
  }
  void poll();

  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
  };
}

/** The three things a Valheim server can be told, on its settings tab. */
export async function renderValheimSettings(
  root: HTMLElement,
  server: { id: string; name: string },
  onSaved: () => void
): Promise<void> {
  let access: ValheimAccess;
  try {
    access = await api.getValheim(server.id);
  } catch (err) {
    root.innerHTML = `<p class="error-text">${escapeHtml(err instanceof ApiError ? err.message : t("nem_sikerult"))}</p>`;
    return;
  }
  root.innerHTML = `
    <form class="vh-settings">
      <div class="field">
        <label for="vh-name">${escapeHtml(t("nev"))}</label>
        <input id="vh-name" maxlength="40" autocomplete="off" value="${escapeHtml(server.name)}" />
      </div>
      <div class="field">
        <label for="vh-password">${escapeHtml(t("jelszo"))}</label>
        <input id="vh-password" maxlength="32" aria-describedby="vh-password-hint" autocomplete="off" spellcheck="false" value="${escapeHtml(access.password)}" />
        <p class="vh-hint" id="vh-password-hint">${escapeHtml(t("vh_password_hint"))}</p>
      </div>
      <div class="field">
        <label for="vh-preset">${escapeHtml(t("nehezseg"))}</label>
        <select id="vh-preset">${presetOptions(access.presets, access.preset)}</select>
      </div>
      <p class="error-text" id="vh-error" role="alert"></p>
      <button class="btn btn-primary">${escapeHtml(t("mentes"))}</button>
    </form>`;

  const value = (id: string) => root.querySelector<HTMLInputElement | HTMLSelectElement>(id)!.value.trim();
  const error = root.querySelector<HTMLElement>("#vh-error")!;
  const button = root.querySelector<HTMLButtonElement>("button")!;
  root.querySelector<HTMLFormElement>("form")!.onsubmit = async (e) => {
    e.preventDefault();
    const name = value("#vh-name") || server.name;
    const password = value("#vh-password");
    // The game would refuse to start on these, so they are caught here.
    const bad = !/^(?!-)[!#-~]{5,32}$/.test(password) || name.toLowerCase().includes(password.toLowerCase());
    // The rules are already on screen; they only have to stand out.
    root.querySelector("#vh-password-hint")!.classList.toggle("error-text", bad);
    root.querySelector("#vh-password")!.setAttribute("aria-invalid", String(bad));
    if (bad) return root.querySelector<HTMLInputElement>("#vh-password")!.focus();
    error.textContent = "";
    button.disabled = true;
    try {
      await api.updateValheim(server.id, { name, password, preset: value("#vh-preset") as ValheimPreset });
      showToast(`${t("mentve")}. ${t("ujrainditas_utan_lep_eletbe")}`);
      onSaved();
    } catch (err) {
      error.textContent = err instanceof ApiError ? err.message : t("mentes_sikertelen");
    }
    button.disabled = false;
  };
}
