import { api, ApiError } from "../api";
import { permissionsFor } from "../auth-state";
import { escapeHtml } from "../lib/escape";
import { gameOf, isFarming } from "../lib/games";
import { t, tf, type LocaleKey } from "../lib/i18n";
import { addressRow, copyOnClick, renderFar, renderInvitePanel, renderRouter, renderWho } from "./InvitePanel";
import { showToast } from "./Toast";
import type { Game, GameAccess, StartProblem } from "../types";

const POLL_MS = 3000;

const PRESET_LABEL: Record<string, LocaleKey> = {
  peaceful: "bekes",
  casual: "preset_casual",
  easy: "preset_easy",
  normal: "preset_normal",
  hard: "preset_hard",
  hardcore: "preset_hardcore",
  classic: "preset_classic",
  expert: "preset_expert",
  master: "preset_master",
  journey: "preset_journey",
  pve: "preset_pve",
  pvp: "preset_pvp",
  survival: "preset_survival",
  sandbox: "preset_sandbox",
  creative: "preset_creative",
};

/** Some are asked what is played, the others how hard it should be. */
export const presetLabel = (presets: string[]): LocaleKey => (presets.includes("pvp") || presets.includes("creative") ? "jatekmod" : "nehezseg");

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
  rust: "rust_note",
  teamspeak: "ts_note",
  "farming-17": "fs_note",
  "farming-19": "fs_note",
  "farming-22": "fs_note",
  "farming-25": "fs_note",
  "the-forest": "saves_note",
  barotrauma: "bt_note",
  // It has no password either.
  mindustry: "rust_note",
  luanti: "lu_note",
};

export const INVITE_CARD_TEXT: Record<Game, LocaleKey> = {
  minecraft: "sh_invite_text",
  "minecraft-bedrock": "be_card_text",
  valheim: "vh_card_text",
  terraria: "tr_card_text",
  "core-keeper": "ck_card_text",
  palworld: "pw_card_text",
  "ark-se": "ark_card_text",
  "ark-sa": "rust_card_text",
  rust: "rust_card_text",
  "7-days-to-die": "tr_card_text",
  teamspeak: "pw_card_text",
  "farming-17": "fs_card_text",
  "farming-19": "fs_card_text",
  "farming-22": "fs_card_text",
  "farming-25": "fs_card_text",
  avorion: "pw_card_text",
  necesse: "tr_card_text",
  "vintage-story": "pw_card_text",
  barotrauma: "pw_card_text",
  mindustry: "rust_card_text",
  luanti: "tr_card_text",
  "v-rising": "pw_card_text",
  "sons-of-the-forest": "pw_card_text",
  "the-forest": "pw_card_text",
  "abiotic-factor": "pw_card_text",
  enshrouded: "pw_card_text",
  "project-zomboid": "pw_card_text",
  satisfactory: "pw_card_text",
  "counter-strike-source": "rust_card_text",
  "garrys-mod": "rust_card_text",
  "team-fortress-2": "rust_card_text",
  "left-4-dead-2": "rust_card_text",
  "half-life-2-deathmatch": "rust_card_text",
  "day-of-defeat-source": "rust_card_text",
  wreckfest: "pw_card_text",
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

/** The games joined by an address, or found by their name. */
interface DirectJoin {
  how: LocaleKey;
  /** Asks for the address and the port one after the other. */
  split?: boolean;
  /** What to type in front of the address. */
  before?: string;
  /** The password goes into the same line, after a question mark. */
  oneLine?: boolean;
  /** The same, after these words. */
  after?: string;
  /** Found by its name in the game's own list. */
  named?: boolean;
  /** What to know about joining through playit.gg. */
  farNote?: LocaleKey;
  /** Has a list of who may come in, instead of a password. */
  listed?: boolean;
}
const DIRECT: Partial<Record<Game, DirectJoin>> = {
  "minecraft-bedrock": { how: "be_how", split: true, farNote: "be_far_note", listed: true },
  palworld: { how: "pw_how" },
  "ark-se": { how: "ark_how", named: true, farNote: "ark_far_note" },
  "ark-sa": { how: "asa_how", before: "open ", oneLine: true },
  rust: { how: "rust_how", before: "connect ", farNote: "rust_far_note" },
  "7-days-to-die": { how: "sd_how", split: true },
  teamspeak: { how: "ts_how", farNote: "ts_far_note" },
  "farming-17": { how: "fs_how" },
  "farming-19": { how: "fs_how" },
  "farming-22": { how: "fs_how" },
  "farming-25": { how: "fs_how" },
  avorion: { how: "av_how" },
  necesse: { how: "nc_how", split: true },
  "vintage-story": { how: "vst_how" },
  barotrauma: { how: "bt_how" },
  mindustry: { how: "mi_how" },
  luanti: { how: "lu_how", split: true },
  "v-rising": { how: "vr_how" },
  "sons-of-the-forest": { how: "sf_how" },
  "the-forest": { how: "fav_how" },
  "abiotic-factor": { how: "af_how" },
  enshrouded: { how: "fav_how" },
  "project-zomboid": { how: "pz_how", split: true },
  satisfactory: { how: "st_how", split: true },
  "counter-strike-source": { how: "src_how", before: "connect ", after: "; password " },
  "garrys-mod": { how: "src_how", before: "connect ", after: "; password " },
  "team-fortress-2": { how: "src_how", before: "connect ", after: "; password " },
  "left-4-dead-2": { how: "src_how", before: "connect ", after: "; password " },
  "half-life-2-deathmatch": { how: "src_how", before: "connect ", after: "; password " },
  "day-of-defeat-source": { how: "src_how", before: "connect ", after: "; password " },
  wreckfest: { how: "fav_how" },
};

/** How friends get in, whichever way the server's game does it. */
export function renderInvite(root: HTMLElement, serverId: string): () => void {
  const game = gameOf(serverId);
  const texts = CODE_TEXTS[game];
  if (texts) return renderCodeInvite(root, serverId, texts);
  const direct = DIRECT[game];
  return direct ? renderDirectInvite(root, serverId, direct) : renderInvitePanel(root, serverId);
}

/** Asks for the way in over and over, and says so if the first time fails. */
function watchAccess(serverId: string, box: HTMLElement, draw: (access: GameAccess) => void): () => void {
  let disposed = false;
  let answered = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  async function poll() {
    try {
      const access = await api.getGame(serverId);
      if (disposed) return;
      answered = true;
      draw(access);
    } catch (err) {
      if (!disposed && !answered) {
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

/** Accents are left out of the name the server goes by, as in the backend. */
const listedName = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[^\x20-\x7e]|["\\?=]/g, "")
    .replace(/ {2,}/g, " ")
    .replace(/^[-\s]+/, "")
    .trim() || "Hearthost";

/** An address at home, and a public one or the router for everybody else. */
function renderDirectInvite(root: HTMLElement, serverId: string, join: DirectJoin): () => void {
  const farming = isFarming(gameOf(serverId));
  const here = ["localhost", "127.0.0.1"].includes(location.hostname);
  const mayOpen = permissionsFor(serverId).settings;
  let disposeFar: (() => void) | null = null;
  let farDrawn = false;
  let drawn = "";
  let name = "";

  root.innerHTML = `
    <div class="inv">
      <section class="inv-card" id="game-panel" hidden></section>
      <section class="inv-card">
        <h3>${escapeHtml(t(farming ? "sh_invite" : "tr_invite"))}</h3>
        <div id="game-access"><p class="inv-note">${escapeHtml(t("betoltes"))}</p></div>
        <p class="inv-note">${escapeHtml(t(join.how))}</p>
        <div id="game-router"></div>
      </section>
      <section class="inv-card" id="game-owner" hidden></section>
      <section class="inv-card" id="game-who" hidden></section>
    </div>`;
  const part = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!;
  copyOnClick(root.querySelector<HTMLElement>(".inv")!);

  function draw(access: GameAccess) {
    const { address, password, ownerKey, panel, running } = access;
    const key = JSON.stringify([address, password, ownerKey, panel, running, name]);
    if (key === drawn) return;
    drawn = key;

    const line = (address: string) => `${join.before ?? ""}${address}${join.oneLine ? `?${password}` : ""}${join.after ? join.after + password : ""}`;
    const row = (label: LocaleKey, host: string) => addressRow(t(label), join.split ? host : line(`${host}:${address!.port}`));
    part("game-access").innerHTML =
      (join.named && name ? addressRow(t("nev"), listedName(name)) : "") +
      (address?.port
        ? (here ? row("inv_here", "127.0.0.1") : "") +
          (address.lan ? row("inv_lan", address.lan) : "") +
          (join.split ? addressRow(t("port"), String(address.port)) : "")
        : "") +
      (password === null || join.oneLine || join.after ? "" : addressRow(t("jelszo"), password));

    const owner = part("game-owner");
    owner.hidden = !ownerKey;
    owner.innerHTML = ownerKey
      ? `<h3>${escapeHtml(t("ts_owner"))}</h3>
         ${addressRow(t("ts_owner_key"), ownerKey)}
         <p class="inv-note">${escapeHtml(t("ts_owner_text"))}</p>`
      : "";

    const page = part("game-panel");
    page.hidden = !panel;
    page.innerHTML = panel
      ? `<h3>${escapeHtml(t("fs_title"))}</h3>
         <p>${escapeHtml(t("fs_steps"))}</p>
         ${
           running
             ? `<div class="inv-actions"><a class="btn btn-primary" target="_blank" rel="noopener noreferrer"
                  href="http://${here ? "localhost" : escapeHtml(location.hostname)}:${panel.port}/">${escapeHtml(t("fs_open"))}</a></div>`
             : `<p>${escapeHtml(t("fs_stopped"))}</p>`
         }
         ${panel.username ? addressRow(t("felhasznalonev"), panel.username) : ""}
         ${panel.passphrase ? addressRow(t("jelszo"), panel.passphrase) : ""}
         ${panel.username || panel.passphrase ? `<p class="inv-note">${escapeHtml(t("fs_first"))}</p>` : ""}
         <p class="inv-note">${escapeHtml(t("fs_admin"))}</p>`
      : "";

    const ports = () => tf("inv_router_ports", { ports: address?.routerPorts ?? "", address: address?.lan ?? "—" });
    /** From a "host:port" out in the world. */
    const farRows = (far: string) => {
      const [host, port = ""] = far.split(":");
      return join.split
        ? addressRow(t("inv_far"), host) + addressRow(t("port"), port)
        : addressRow(t("inv_far"), line(far));
    };
    const router = (box: HTMLElement) =>
      renderRouter(box, serverId, {
        byHand: ports(),
        // Found by name, these need no address.
        rows: (host) => (join.named || !address?.port ? "" : farRows(`${host}:${address.port}`)),
      });
    if (address && mayOpen) {
      // Looks after itself from here on.
      if (farDrawn) return;
      farDrawn = true;
      if (address.tunnel) {
        disposeFar = renderFar(part("game-router"), serverId, {
          rows: farRows,
          router,
          note: join.farNote && t(join.farNote),
        });
      } else {
        part("game-router").innerHTML = `<h4>${escapeHtml(t("inv_far"))}</h4><div class="inv-router"></div>`;
        router(part("game-router").querySelector<HTMLElement>(".inv-router")!);
      }
    } else {
      part("game-router").innerHTML = address?.routerPorts
        ? `<h4>${escapeHtml(t("inv_far"))}</h4>
           <p class="inv-note">${escapeHtml(`${t("inv_router_needed")} ${ports()}`)}</p>`
        : "";
    }
  }

  if (join.named) {
    void api
      .getServer(serverId)
      .then((server) => (name = server.name))
      .catch(() => undefined);
  }
  const stop = watchAccess(serverId, part("game-access"), draw);
  const stopWho = join.listed && permissionsFor(serverId).players ? renderWho(part("game-who"), serverId, "only") : null;
  return () => {
    stop();
    stopWho?.();
    disposeFar?.();
  };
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

  return watchAccess(serverId, box, draw);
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
  // These put it into a line of their own, where any sign may mean something.
  const simple = DIRECT[gameOf(server.id)] !== undefined;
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
        <p class="game-hint" id="game-password-hint">${escapeHtml(t(simple ? "game_password_simple" : "game_password_hint"))}</p>
      </div>`
      }
      <div class="field" ${access.presets.length > 1 ? "" : "hidden"}>
        <label for="game-preset">${escapeHtml(t(presetLabel(access.presets)))}</label>
        <select id="game-preset" ${access.presetFixed ? "disabled" : ""}>${presetOptions(access.presets, access.preset)}</select>
        ${access.presetFixed ? `<p class="game-hint">${escapeHtml(t(gameOf(server.id) === "terraria" ? "preset_fixed" : "preset_stays"))}</p>` : ""}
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
      const bad = simple
        ? !/^[A-Za-z0-9]{5,32}$/.test(password)
        : !/^(?!-)[!#-~]{5,32}$/.test(password) || name.toLowerCase().includes(password.toLowerCase());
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
