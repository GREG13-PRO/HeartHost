import { api, ApiError } from "../api";
import { GAME_NOTE, presetLabel, presetOptions, problemText, renderInvite } from "../components/GamePanels";
import { allowPlayer, GAMERTAG_RE, PLAYER_NAME_RE } from "../components/InvitePanel";
import { showToast } from "../components/Toast";
import { requestTour } from "../components/Tour";
import { escapeHtml } from "../lib/escape";
import { gameSlug } from "../lib/catalog";
import { gameArt, gameName } from "../lib/game-art";
import { gameText } from "../lib/game-texts";
import { isFarming, sizeText } from "../lib/games";
import { getLanguage, t, tf, type LocaleKey } from "../lib/i18n";
import { icon } from "../lib/icons";
import { openAddServerModal } from "./AddServerModal";
import { renderCatalog, type Offers } from "./CatalogView";
import type {
  Game,
  InstallDefaults,
  InstallProgress,
  ServerInstallType,
  ServerTypeOption,
} from "../types";

/**
 * From nothing to a running server that friends can join.
 *
 * Asks only what nobody else can answer: a name, a version, who you are in the
 * game, and Mojang's licence. Folder, port and memory are worked out by the
 * backend and shown under Advanced for whoever cares.
 *
 * The other games need even less: a name and a difficulty. They are only offered
 * where their servers can run.
 *
 * Four screens in one place: all the games, the questions, the work, and the
 * invitation.
 */

const FIRST_START_TIMEOUT_MS = 8 * 60_000;
/** ARK and Rust build or load a whole island first. */
const HOSTED_START_TIMEOUT_MS = 20 * 60_000;
const MEMORY_CHOICES = [1024, 2048, 3072, 4096, 6144, 8192, 12288];

/** Who a Minecraft server is for. Phones have a Minecraft of their own. */
type Edition = "java" | "bedrock" | "both";
const EDITIONS: Record<Edition, { label: LocaleKey; hint: LocaleKey }> = {
  java: { label: "wz_ed_java", hint: "wz_ed_java_hint" },
  bedrock: { label: "wz_ed_bedrock", hint: "wz_ed_bedrock_hint" },
  both: { label: "wz_ed_both", hint: "wz_ed_both_hint" },
};
/** The ones Geyser, which lets phones in, can be added to. */
const TAKES_PHONES = ["paper", "purpur"];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const onWindows = navigator.userAgent.includes("Windows");

type Step = "java" | "server" | "start";
const STEPS: { id: Step; label: LocaleKey }[] = [
  { id: "java", label: "wz_step_java" },
  { id: "server", label: "wz_step_server" },
  { id: "start", label: "wz_step_start" },
];
/** These build no world when they first start: voice chat, and games played on ready-made maps. */
const NO_WORLD: Game[] = [
  "teamspeak",
  "counter-strike-source",
  "garrys-mod",
  "team-fortress-2",
  "left-4-dead-2",
  "half-life-2-deathmatch",
  "day-of-defeat-source",
  "wreckfest",
];
/** Only Minecraft runs on Java, and Farming Simulator is already installed. */
const stepsOf = (game: Game) =>
  STEPS.filter((step) => (step.id === "java" ? game === "minecraft" : step.id !== "server" || !isFarming(game))).map((step) =>
    step.id === "start" && NO_WORLD.includes(game) ? { ...step, label: "wz_step_start_plain" as const } : step,
  );

/** Chosen on the page of all games, for the wizard that opens next. */
let wanted: { game: Game; offers: Offers; edition?: Edition; name?: string } | null = null;

export function openWizardWith(game: Game, offers: Offers): void {
  wanted = { game, offers };
  location.hash = "#/new";
}

interface WizardOptions {
  first: boolean;
  onCreated: () => void;
}

/** First all the games to choose from, then the few questions about that one. */
export function renderWizard(root: HTMLElement, options: WizardOptions): () => void {
  let dispose = () => {};
  const show = (render: () => () => void) => {
    dispose();
    dispose = render();
    root.closest("#main-content")?.scrollTo(0, 0);
  };
  const ask = (game: Game, offers: Offers, edition?: Edition, name?: string) =>
    show(() => renderQuestions(root, options, game, offers, choose, ask, edition, name));
  const choose = () => show(() => renderCatalog(root, { making: { first: options.first }, choose: ask }));

  const asked = wanted;
  wanted = null;
  if (asked) ask(asked.game, asked.offers, asked.edition, asked.name);
  else choose();
  return () => dispose();
}

function renderQuestions(
  root: HTMLElement,
  options: WizardOptions,
  game: Game,
  offers: Offers,
  chooseAnother: () => void,
  askAgain: (game: Game, offers: Offers, edition: Edition, name: string) => void,
  edition: Edition = game === "minecraft-bedrock" ? "bedrock" : "java",
  typedName = t("wz_name_default")
): () => void {
  const isMinecraft = game === "minecraft" || game === "minecraft-bedrock";
  /** Mojang's server for phones only runs where the program offers it. */
  const editions = (Object.keys(EDITIONS) as Edition[]).filter(
    (one) => one !== "bedrock" || offers.games.some(({ id }) => id === "minecraft-bedrock")
  );
  let disposed = false;
  let disposeInvite: (() => void) | null = null;

  const page = (body: string) => {
    root.innerHTML = `<div class="wz"><div class="wz-inner">${body}</div></div>`;
  };
  const part = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;

  // ------------------------------------------------------------ the questions

  page(`
    <header class="wz-head">
      <h2>${escapeHtml(t("wz_title"))}</h2>
      <p>${escapeHtml(t("wz_sub"))}</p>
    </header>
    <form class="wz-card" id="wz-form">
      <div class="wz-chosen" data-game="${game}">
        ${gameArt(game, 60)}
        <div>
          <h3>${escapeHtml(gameName(game))}</h3>
          <p>${escapeHtml(gameText(gameSlug(gameName(game))))}</p>
        </div>
        <button type="button" class="btn" id="wz-other">${escapeHtml(t("wz_other_game"))}</button>
      </div>
      ${
        isMinecraft
          ? `<fieldset class="field wz-editions">
        <legend>${escapeHtml(t("wz_edition"))}</legend>
        ${editions
          .map(
            (one) => `
        <label class="wz-edition">
          <input type="radio" name="wz-edition" value="${one}" ${one === edition ? "checked" : ""} />
          <span><strong>${escapeHtml(t(EDITIONS[one].label))}</strong><small>${escapeHtml(t(EDITIONS[one].hint))}</small></span>
        </label>`
          )
          .join("")}
      </fieldset>`
          : ""
      }
      <div class="field">
        <label for="wz-name">${escapeHtml(t("wz_name"))}</label>
        <input id="wz-name" maxlength="40" autocomplete="off" value="${escapeHtml(typedName)}" />
      </div>
      <div data-only="hosted" hidden>
        <div class="field" id="wz-preset-field">
          <label for="wz-preset" id="wz-preset-label">${escapeHtml(t("nehezseg"))}</label>
          <select id="wz-preset"></select>
          <p class="wz-hint" id="wz-preset-hint">${escapeHtml(t("preset_fixed"))}</p>
        </div>
        <div class="field" id="wz-gamedir-field" hidden>
          <label for="wz-gamedir" id="wz-gamedir-label"></label>
          <input id="wz-gamedir" spellcheck="false" autocomplete="off" />
          <p class="wz-hint">${escapeHtml(t("game_folder_hint"))}</p>
        </div>
        <p class="wz-hint" id="wz-needs"></p>
        <p class="wz-warning" id="wz-untested" hidden>${escapeHtml(t("game_untested"))}</p>
        <p class="wz-warning" id="wz-memory-warning" hidden></p>
      </div>
      <div class="field" data-only="minecraft">
        <label for="wz-version">${escapeHtml(t("wz_version"))}</label>
        <select id="wz-version"><option value="">${escapeHtml(t("verziok_betoltese"))}</option></select>
        <p class="wz-hint">${escapeHtml(t("wz_version_hint"))}</p>
      </div>
      <div class="field" id="wz-player-field">
        <label for="wz-player">${escapeHtml(t("wz_player"))}</label>
        <input id="wz-player" maxlength="20" autocomplete="off" spellcheck="false" />
        <p class="wz-hint">${escapeHtml(t(game === "minecraft-bedrock" ? "be_name" : edition === "both" ? "be_player_hint" : "wz_player_hint"))}</p>
      </div>
      <details class="wz-more">
        <summary>${escapeHtml(t("kat_halado"))}</summary>
        <div class="field" data-only="minecraft">
          <label for="wz-type">${escapeHtml(t("wz_type"))}</label>
          <select id="wz-type"><option value="paper">Paper</option></select>
        </div>
        <div class="field">
          <label for="wz-folder">${escapeHtml(t("mappa"))}</label>
          <input id="wz-folder" spellcheck="false" />
        </div>
        <div class="wz-two" data-only="minecraft">
          <div class="field">
            <label for="wz-port">${escapeHtml(t("port"))}</label>
            <input id="wz-port" type="number" min="1" max="65535" />
          </div>
          <div class="field">
            <label for="wz-memory">${escapeHtml(t("memoria"))}</label>
            <select id="wz-memory"></select>
          </div>
        </div>
        <button type="button" class="btn" id="wz-existing" data-only="minecraft">${escapeHtml(t("wz_existing"))}</button>
      </details>
      <div class="checkbox-row wz-eula" id="wz-eula-row">
        <input type="checkbox" id="wz-eula" />
        <label for="wz-eula">${escapeHtml(t("eula_elfogadas"))}
          <a href="https://aka.ms/MinecraftEULA" target="_blank" rel="noopener noreferrer">${escapeHtml(t("eula_link"))}</a></label>
      </div>
      <div class="checkbox-row wz-eula" id="wz-licence-row" hidden>
        <input type="checkbox" id="wz-licence" />
        <label for="wz-licence"><span id="wz-licence-text"></span>
          <a id="wz-licence-link" target="_blank" rel="noopener noreferrer">${escapeHtml(t("eula_link"))}</a></label>
      </div>
      <p class="error-text" id="wz-error" role="alert"></p>
      <button class="btn btn-primary btn-big wz-go">${escapeHtml(t("wz_create"))}</button>
    </form>`);

  const nameInput = part<HTMLInputElement>("#wz-name");
  const playerInput = part<HTMLInputElement>("#wz-player");
  const versionSelect = part<HTMLSelectElement>("#wz-version");
  const typeSelect = part<HTMLSelectElement>("#wz-type");
  const folderInput = part<HTMLInputElement>("#wz-folder");
  const portInput = part<HTMLInputElement>("#wz-port");
  const memorySelect = part<HTMLSelectElement>("#wz-memory");
  const eulaBox = part<HTMLInputElement>("#wz-eula");
  const errorLine = part<HTMLElement>("#wz-error");
  // Not after another edition was picked: whoever does it with the keys stays there.
  if (typedName === t("wz_name_default")) nameInput.select();
  part("#wz-other").onclick = chooseAnother;
  root.querySelectorAll<HTMLInputElement>("[name=wz-edition]").forEach((radio) => {
    radio.onchange = () => {
      const chosen = radio.value as Edition;
      askAgain(chosen === "bedrock" ? "minecraft-bedrock" : "minecraft", offers, chosen, nameInput.value);
      root.querySelector<HTMLInputElement>(`[name=wz-edition][value=${chosen}]`)?.focus();
    };
  });

  let types: ServerTypeOption[] = [];
  let defaults: InstallDefaults | null = null;
  let defaultsFor = "";
  /** Typed in by hand, so a changed name no longer moves it. */
  let ownFolder = false;
  folderInput.oninput = () => (ownFolder = folderInput.value.trim() !== "");

  // ---- what this game needs to be told

  const hosted = offers.games.find((found) => found.id === game);

  /** Shows the fields of the chosen game, and only those. */
  function showFields() {
    root.querySelectorAll<HTMLElement>("[data-only]").forEach((el) => (el.hidden = (el.dataset.only === "minecraft") !== (game === "minecraft")));
    // A proxy runs no world: there is nobody to let in and no licence to it.
    const world = game === "minecraft" && !isProxy();
    part("#wz-player-field").hidden = !world && game !== "minecraft-bedrock";
    part("#wz-eula-row").hidden = !world;
    errorLine.textContent = "";

    const chosen = hosted;
    part("#wz-licence-row").hidden = !chosen?.licence;
    if (!chosen) return;
    if (chosen.licence) {
      part<HTMLInputElement>("#wz-licence").checked = false;
      part("#wz-licence-text").textContent = tf("licence_accept", { game: chosen.label });
      part<HTMLAnchorElement>("#wz-licence-link").href = chosen.licence;
    }
    part("#wz-gamedir-field").hidden = !chosen.ownCopy;
    part("#wz-gamedir-label").textContent = tf("game_folder", { game: chosen.label });
    part<HTMLInputElement>("#wz-gamedir").value = chosen.ownCopy?.found ?? "";
    part("#wz-preset-field").hidden = chosen.presets.length < 2;
    part("#wz-preset-label").textContent = t(presetLabel(chosen.presets));
    part("#wz-untested").hidden = !chosen.untested;
    part("#wz-preset").innerHTML = presetOptions(chosen.presets, chosen.defaultPreset);
    part("#wz-preset-hint").hidden = game !== "terraria";
    const note = GAME_NOTE[game];
    // TeamSpeak is free, and Farming Simulator has nothing to fetch.
    const needs = chosen.ownCopy
      ? ""
      : game === "teamspeak"
        ? tf("game_download", { size: sizeText(chosen.downloadMb) })
        : tf("game_needs", { game: chosen.label, size: sizeText(chosen.downloadMb) });
    part("#wz-needs").textContent = [needs, note ? t(note) : ""].filter(Boolean).join(" ");
    const warning = part("#wz-memory-warning");
    const have = Math.round(offers.memoryMb / 1024);
    warning.hidden = !chosen.tightMemory && !chosen.memoryNeededMb;
    warning.textContent = chosen.memoryNeededMb
      ? tf("game_memory_short", { n: have, need: Math.round(chosen.memoryNeededMb / 1000) })
      : tf("game_memory_warning", { n: have });
  }

  const isProxy = () => types.find((type) => type.id === typeSelect.value)?.kind === "proxy";

  async function loadDefaults() {
    const name = nameInput.value.trim();
    if (!name || name === defaultsFor) return;
    const found = await api.installDefaults(name);
    if (!defaults) {
      portInput.value = String(found.port);
      const choices = [...new Set([...MEMORY_CHOICES, found.memoryMb])].sort((a, b) => a - b);
      memorySelect.innerHTML = choices
        .map((mb) => `<option value="${mb}" ${mb === found.memoryMb ? "selected" : ""}>${mb / 1024} GB</option>`)
        .join("");
    }
    defaults = found;
    defaultsFor = name;
    if (!ownFolder) folderInput.value = found.folder;
  }

  async function loadVersions() {
    const type = typeSelect.value as ServerInstallType;
    versionSelect.innerHTML = `<option value="">${escapeHtml(t("verziok_betoltese"))}</option>`;
    try {
      const versions = await api.listServerVersions(type);
      if (disposed || typeSelect.value !== type) return;
      versionSelect.innerHTML = versions
        .map((version) => `<option value="${escapeHtml(version)}">${escapeHtml(version)}</option>`)
        .join("");
    } catch {
      if (!disposed) {
        versionSelect.innerHTML = `<option value="">${escapeHtml(t("nem_sikerult_betolteni_a_verziokat"))}</option>`;
      }
    }
  }

  const reportDefaults = (err: unknown) => {
    if (!disposed) errorLine.textContent = err instanceof ApiError ? err.message : t("nem_sikerult_betolteni");
  };
  let nameTimer: ReturnType<typeof setTimeout> | undefined;
  nameInput.oninput = () => {
    clearTimeout(nameTimer);
    nameTimer = setTimeout(() => void loadDefaults().catch(reportDefaults), 400);
  };
  typeSelect.onchange = () => {
    showFields();
    void loadVersions();
  };
  part("#wz-existing").onclick = () =>
    openAddServerModal(() => {
      options.onCreated();
      location.hash = "";
    });

  if (game !== "minecraft") showFields();
  void loadDefaults().catch(reportDefaults);
  if (game === "minecraft") void loadVersions();
  void api.listServerTypes().then((found) => {
    if (disposed) return;
    types = found;
    typeSelect.innerHTML = found
      .filter(({ id }) => edition !== "both" || TAKES_PHONES.includes(id))
      .map(({ id, label }) => `<option value="${id}" ${id === "paper" ? "selected" : ""}>${escapeHtml(label)}</option>`)
      .join("");
  });

  part<HTMLFormElement>("#wz-form").onsubmit = async (e) => {
    e.preventDefault();
    const fail = (message: string, field?: HTMLElement) => {
      errorLine.textContent = message;
      field?.focus();
    };
    fail("");
    const name = nameInput.value.trim();
    const player = (hosted && game !== "minecraft-bedrock") || isProxy() ? "" : playerInput.value.trim();
    if (!name) return fail(t("wz_name"), nameInput);
    if (hosted) {
      if (!hosted.enoughDisk) return fail(tf("game_no_disk", { size: sizeText(hosted.neededGb * 1000) }));
      const gameDir = part<HTMLInputElement>("#wz-gamedir");
      if (hosted.ownCopy && !gameDir.value.trim()) return fail(tf("game_folder", { game: hosted.label }), gameDir);
      const licence = part<HTMLInputElement>("#wz-licence");
      if (player && !GAMERTAG_RE.test(player)) return fail(t("be_name"), playerInput);
      if (hosted.licence && !licence.checked) return fail(t("licence_needed"), licence);
    } else {
      if (!versionSelect.value) return fail(t("valassz_verziot"), versionSelect);
      if (player && !PLAYER_NAME_RE.test(player)) return fail(t("wz_player_bad"), playerInput);
      if (!isProxy() && !eulaBox.checked) return fail(t("eula_kotelezo"), eulaBox);
    }

    const button = part<HTMLButtonElement>(".wz-go");
    button.disabled = true;
    try {
      // The name may have been typed a moment ago, and the port may be gone.
      await loadDefaults();
    } catch (err) {
      reportDefaults(err);
      button.disabled = false;
      return;
    }
    const chosen = {
      name,
      player,
      preset: part<HTMLSelectElement>("#wz-preset").value,
      gameDir: hosted?.ownCopy ? part<HTMLInputElement>("#wz-gamedir").value.trim() : undefined,
      acceptLicence: hosted?.licence ? part<HTMLInputElement>("#wz-licence").checked : undefined,
      proxy: !hosted && isProxy(),
      type: typeSelect.value as ServerInstallType,
      version: versionSelect.value,
      folder: folderInput.value.trim() || defaults!.folder,
      port: Number(portInput.value) || defaults!.port,
      memoryMb: Number(memorySelect.value) || defaults!.memoryMb,
      rcon: { enabled: true, port: defaults!.rconPort, password: defaults!.rconPassword },
    };
    void build(chosen);
  };

  // ----------------------------------------------------------------- the work

  interface Chosen {
    name: string;
    player: string;
    preset: string;
    gameDir?: string;
    acceptLicence?: boolean;
    proxy: boolean;
    type: ServerInstallType;
    version: string;
    folder: string;
    port: number;
    memoryMb: number;
    rcon: { enabled: boolean; port: number; password: string };
  }

  /** Marks where it is; everything above is done, everything below is waiting. */
  function showStep(current: Step, progress?: InstallProgress) {
    const at = stepsOf(game).findIndex((step) => step.id === current);
    root.querySelectorAll<HTMLElement>(".wz-step").forEach((el, index) => {
      el.dataset.state = index < at ? "done" : index === at ? "now" : "next";
      const share = index === at && progress?.totalBytes ? progress.receivedBytes / progress.totalBytes : null;
      const bar = el.querySelector<HTMLElement>(".wz-bar")!;
      bar.hidden = share === null;
      if (share === null) return;
      bar.firstElementChild!.setAttribute("style", `width:${Math.min(100, share * 100)}%`);
      el.querySelector(".wz-mb")!.textContent =
        `${Math.round(progress!.receivedBytes / 1024 ** 2)} / ${Math.round(progress!.totalBytes! / 1024 ** 2)} MB`;
    });
    root.querySelectorAll<HTMLElement>(".wz-step:not([data-state=now]) .wz-mb").forEach((el) => (el.textContent = ""));
  }

  async function follow(progressId: string, stillInstalling: () => boolean) {
    while (stillInstalling() && !disposed) {
      const progress = await api.installProgress(progressId).catch(() => null);
      if (progress && stillInstalling() && !disposed) {
        showStep(progress.phase === "java" ? "java" : "server", progress);
      }
      await sleep(400);
    }
  }

  function showFailure(message: string, serverId?: string, name?: string) {
    if (disposed) return;
    page(`
      <div class="wz-card wz-failed">
        <h2>${escapeHtml(t("wz_failed"))}</h2>
        <p>${escapeHtml(message)}</p>
        <div class="sh-actions">
          ${
            serverId
              ? `<a class="btn btn-primary btn-big" href="#/server/${encodeURIComponent(serverId)}">${escapeHtml(t("wz_continue"))}</a>`
              : `<button type="button" class="btn btn-primary btn-big" id="wz-again">${escapeHtml(t("wz_retry"))}</button>`
          }
        </div>
      </div>`);
    // Nothing was created, so the way on is the same questions again.
    root.querySelector<HTMLButtonElement>("#wz-again")?.addEventListener("click", () => {
      wanted = { game, offers, edition, name };
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
  }

  async function build(chosen: Chosen) {
    page(`
      <header class="wz-head">
        <h2>${escapeHtml(t("wz_working"))}</h2>
        <p>${escapeHtml(t("wz_working_sub"))}</p>
      </header>
      <div class="wz-card">
        <ol class="wz-steps">
          ${stepsOf(game).map(
            ({ label }) => `
            <li class="wz-step" data-state="next">
              <span class="wz-mark">${icon("check", 14)}</span>
              <span class="wz-label">${escapeHtml(t(label))}</span>
              <span class="wz-mb"></span>
              <span class="wz-bar" hidden><span></span></span>
            </li>`
          ).join("")}
        </ol>
        ${onWindows ? `<p class="wz-hint">${escapeHtml(t("wz_firewall"))}</p>` : ""}
      </div>`);
    showStep(stepsOf(game)[0].id);

    let installing = true;
    const progressId = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    void follow(progressId, () => installing);
    let id: string;
    try {
      const server =
        game !== "minecraft"
          ? await api.installGame(game, {
              name: chosen.name,
              folder: chosen.folder,
              preset: chosen.preset,
              progressId,
              gameDir: chosen.gameDir,
              acceptLicence: chosen.acceptLicence,
            })
          : await api.installServer({
              name: chosen.name,
              folder: chosen.folder,
              type: chosen.type,
              version: chosen.version,
              settings: chosen.proxy
                ? { memoryMb: chosen.memoryMb }
                : { memoryMb: chosen.memoryMb, port: chosen.port, motd: chosen.name },
              rcon: chosen.proxy ? undefined : chosen.rcon,
              acceptEula: !chosen.proxy,
              bedrock: edition === "both",
              progressId,
            });
      id = server.id;
    } catch (err) {
      installing = false;
      return showFailure(err instanceof ApiError ? err.message : t("ismeretlen_hiba_tortent"), undefined, chosen.name);
    }
    installing = false;
    if (!disposed) showStep("start");

    try {
      // New servers only let in the people on their list. Older versions leave
      // the door open, which is no way to start on a public address.
      if (game === "minecraft" && !chosen.proxy) await api.setWhitelistMode(id, true);
      await api.startServer(id);
    } catch (err) {
      return showFailure(err instanceof ApiError ? err.message : t("muvelet_sikertelen"), id);
    } finally {
      options.onCreated();
    }

    const deadline = Date.now() + (game === "minecraft" ? FIRST_START_TIMEOUT_MS : HOSTED_START_TIMEOUT_MS);
    while (!disposed) {
      await sleep(1500);
      const server = await api.getServer(id).catch(() => null);
      if (!server) continue;
      if (server.running && (server.players || chosen.proxy)) break;
      if (!server.running || Date.now() > deadline) {
        const problem = await api.startProblem(id).catch(() => null);
        return showFailure(problemText(game, problem ?? "other"), id);
      }
    }
    // Only where joining it is known to wake it again.
    if (game === "minecraft" && !chosen.proxy) await api.setSleep(id, "auto", getLanguage()).catch(() => undefined);
    if (disposed) return;

    requestTour();
    if (chosen.player) {
      try {
        if (game === "minecraft-bedrock") await api.allowPhone(id, chosen.player, true);
        else if (await allowPlayer(id, chosen.player)) await api.playerAction(id, chosen.player, "op");
        else showToast(tf("inv_unknown", { name: chosen.player }), "error");
      } catch (err) {
        showToast(err instanceof ApiError ? err.message : t("muvelet_sikertelen"), "error");
      }
    }
    if (!disposed) invite(id);
  }

  // ----------------------------------------------------------- the invitation

  function invite(id: string) {
    options.onCreated();
    page(`
      <header class="wz-head">
        <span class="wz-tick">${icon("check", 30)}</span>
        <h2>${escapeHtml(t("wz_done"))}</h2>
        <p>${escapeHtml(t(isFarming(game) ? "fs_running" : "wz_done_sub"))}</p>
      </header>
      <div id="wz-invite"></div>
      <a class="btn btn-primary btn-big wz-go" href="#/server/${encodeURIComponent(id)}">${escapeHtml(t("wz_continue"))}</a>`);
    disposeInvite = renderInvite(part("#wz-invite"), id);
  }

  return () => {
    disposed = true;
    clearTimeout(nameTimer);
    disposeInvite?.();
  };
}
