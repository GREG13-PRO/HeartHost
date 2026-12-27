import { api, ApiError } from "../api";
import { escapeHtml } from "../lib/escape";
import { gameOf } from "../lib/games";
import { t, type LocaleKey } from "../lib/i18n";
import { addressRow, copyOnClick, renderInvitePanel } from "./InvitePanel";
import { showToast } from "./Toast";
import type { Game, GameAccess, StartProblem } from "../types";

const POLL_MS = 3000;

const PRESET_LABEL: Record<string, LocaleKey> = {
  casual: "preset_casual",
  easy: "preset_easy",
  normal: "preset_normal",
  hard: "preset_hard",
  hardcore: "preset_hardcore",
  classic: "preset_classic",
  expert: "preset_expert",
  master: "preset_master",
  journey: "preset_journey",
};

export const presetOptions = (presets: string[], chosen: string): string =>
  presets
    .map((preset) => {
      const label = PRESET_LABEL[preset] ? t(PRESET_LABEL[preset]) : preset;
      return `<option value="${escapeHtml(preset)}" ${preset === chosen ? "selected" : ""}>${escapeHtml(label)}</option>`;
    })
    .join("");

/** What to know before making one, beyond having the game. */
export const GAME_NOTE: Partial<Record<Game, LocaleKey>> = {
  terraria: "tr_note",
  "core-keeper": "ck_note",
};

export const INVITE_CARD_TEXT: Record<Game, LocaleKey> = {
  minecraft: "sh_invite_text",
  valheim: "vh_card_text",
  terraria: "tr_card_text",
  "core-keeper": "ck_card_text",
};

const PROBLEM_TEXT: Record<StartProblem, LocaleKey> = {
  port: "prob_port",
  memory: "prob_memory",
  eula: "prob_eula",
  java: "prob_java",
  locked: "prob_locked",
  online: "prob_online",
  other: "prob_other",
};

/** Why it did not start, in words that fit the game. */
export const problemText = (game: Game, problem: StartProblem): string =>
  // Only Minecraft has its port among the settings.
  t(problem === "port" && game !== "minecraft" ? "prob_port_game" : PROBLEM_TEXT[problem]);

const CODE_TEXTS: Partial<Record<Game, { title: LocaleKey; label: LocaleKey; how: LocaleKey; keeps: LocaleKey }>> = {
  valheim: { title: "vh_invite", label: "vh_code", how: "vh_how", keeps: "vh_code_changes" },
  "core-keeper": { title: "ck_invite", label: "ck_id", how: "ck_how", keeps: "ck_id_stays" },
};

/** How friends get in, whichever way the server's game does it. */
export function renderInvite(root: HTMLElement, serverId: string): () => void {
  const texts = CODE_TEXTS[gameOf(serverId)];
  return texts ? renderCodeInvite(root, serverId, texts) : renderInvitePanel(root, serverId);
}

/**
 * A code to send, and where to type it.
 *
 * There is no address to hand out and no router to open, because the game
 * carries the connection itself. Valheim picks a new code whenever the server
 * starts, so this keeps asking for as long as it is on screen.
 */
function renderCodeInvite(
  root: HTMLElement,
  serverId: string,
  texts: NonNullable<(typeof CODE_TEXTS)[Game]>
): () => void {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let drawn = "";

  root.innerHTML = `
    <div class="inv">
      <section class="inv-card">
        <h3>${escapeHtml(t(texts.title))}</h3>
        <div id="game-access"><p class="inv-note">${escapeHtml(t("betoltes"))}</p></div>
        <p class="inv-note">${escapeHtml(t(texts.how))}</p>
        <p class="inv-note">${escapeHtml(t(texts.keeps))}</p>
      </section>
    </div>`;
  const box = root.querySelector<HTMLElement>("#game-access")!;
  copyOnClick(root.querySelector<HTMLElement>(".inv")!);

  function draw(access: GameAccess) {
    const key = JSON.stringify([access.running, access.joinCode, access.password]);
    if (key === drawn) return;
    drawn = key;
    const code = access.joinCode
      ? addressRow(t(texts.label), access.joinCode)
      : access.running
        ? `<p class="inv-wait"><span class="spinner"></span>${escapeHtml(t("vh_code_waiting"))}</p>`
        : `<p>${escapeHtml(t("vh_code_stopped"))}</p>`;
    box.innerHTML = code + (access.password === null ? "" : addressRow(t("jelszo"), access.password));
  }

  async function poll() {
    try {
      const access = await api.getGame(serverId);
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

/** The few things a server of another game can be told, on its settings tab. */
export async function renderGameSettings(
  root: HTMLElement,
  server: { id: string; name: string },
  onSaved: () => void
): Promise<void> {
  let access: GameAccess;
  try {
    access = await api.getGame(server.id);
  } catch (err) {
    root.innerHTML = `<p class="error-text">${escapeHtml(err instanceof ApiError ? err.message : t("nem_sikerult"))}</p>`;
    return;
  }
  root.innerHTML = `
    <form class="game-settings">
      <div class="field">
        <label for="game-name">${escapeHtml(t("nev"))}</label>
        <input id="game-name" maxlength="40" autocomplete="off" value="${escapeHtml(server.name)}" />
      </div>
      ${
        access.password === null
          ? ""
          : `<div class="field">
        <label for="game-password">${escapeHtml(t("jelszo"))}</label>
        <input id="game-password" maxlength="32" aria-describedby="game-password-hint" autocomplete="off" spellcheck="false" value="${escapeHtml(access.password)}" />
        <p class="game-hint" id="game-password-hint">${escapeHtml(t("game_password_hint"))}</p>
      </div>`
      }
      <div class="field">
        <label for="game-preset">${escapeHtml(t("nehezseg"))}</label>
        <select id="game-preset" ${access.presetFixed ? "disabled" : ""}>${presetOptions(access.presets, access.preset)}</select>
        ${access.presetFixed ? `<p class="game-hint">${escapeHtml(t("preset_fixed"))}</p>` : ""}
      </div>
      <p class="error-text" id="game-error" role="alert"></p>
      <button class="btn btn-primary">${escapeHtml(t("mentes"))}</button>
    </form>`;

  const value = (id: string) => root.querySelector<HTMLInputElement | HTMLSelectElement>(id)!.value.trim();
  const error = root.querySelector<HTMLElement>("#game-error")!;
  const button = root.querySelector<HTMLButtonElement>("button")!;
  root.querySelector<HTMLFormElement>("form")!.onsubmit = async (e) => {
    e.preventDefault();
    const name = value("#game-name") || server.name;
    const password = access.password === null ? undefined : value("#game-password");
    if (password !== undefined) {
      // The game would refuse to start on these, so they are caught here.
      const bad = !/^(?!-)[!#-~]{5,32}$/.test(password) || name.toLowerCase().includes(password.toLowerCase());
      // The rules are already on screen; they only have to stand out.
      root.querySelector("#game-password-hint")!.classList.toggle("error-text", bad);
      root.querySelector("#game-password")!.setAttribute("aria-invalid", String(bad));
      if (bad) return root.querySelector<HTMLInputElement>("#game-password")!.focus();
    }
    error.textContent = "";
    button.disabled = true;
    try {
      await api.updateGame(server.id, {
        name,
        password,
        preset: access.presetFixed ? undefined : value("#game-preset"),
      });
      showToast(`${t("mentve")}. ${t("ujrainditas_utan_lep_eletbe")}`);
      onSaved();
    } catch (err) {
      error.textContent = err instanceof ApiError ? err.message : t("mentes_sikertelen");
    }
    button.disabled = false;
  };
}
