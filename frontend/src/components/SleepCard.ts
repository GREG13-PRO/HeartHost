import { api, ApiError } from "../api";
import { escapeHtml } from "../lib/escape";
import { gameOf } from "../lib/games";
import { getLanguage, t } from "../lib/i18n";
import { icon } from "../lib/icons";
import { showToast } from "./Toast";
import type { Game, ServerWithStatus } from "../types";

/** Known to wake for something that behaves like the game, but not for the game. */
const UNTRIED_WAKING: Game[] = ["palworld", "rust"];

/**
 * The switch for closing a server while nobody is in.
 *
 * Fills the box it is given, and hides it for a server that cannot do this.
 * Gives back what to call with the server's latest state.
 */
export function mountSleepCard(root: HTMLElement, serverId: string): (server: ServerWithStatus) => void {
  root.hidden = true;
  root.innerHTML = `
    <span class="sh-icon">${icon("moon", 20)}</span>
    <h3>${escapeHtml(t("sl_card"))}</h3>
    <p>${escapeHtml(t("sl_text"))}</p>
    <p class="sh-last">${escapeHtml(t("sl_firewall"))}</p>
    ${UNTRIED_WAKING.includes(gameOf(serverId)) ? `<p class="sh-last">${escapeHtml(t("sl_new"))}</p>` : ""}
    <label class="checkbox-row"><input type="checkbox" data-sleep />${escapeHtml(t("sl_on"))}</label>`;
  const box = root.querySelector<HTMLInputElement>("[data-sleep]")!;
  box.onchange = async () => {
    box.disabled = true;
    try {
      await api.setSleep(serverId, box.checked, getLanguage());
    } catch (err) {
      box.checked = !box.checked;
      showToast(err instanceof ApiError ? err.message : t("muvelet_sikertelen"), "error");
    }
    box.disabled = false;
  };
  return (server) => {
    root.hidden = !server.canSleep;
    if (!box.disabled) box.checked = Boolean(server.sleep);
  };
}
