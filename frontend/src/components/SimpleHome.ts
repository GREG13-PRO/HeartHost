import { api, ApiError } from "../api";
import { permissionsFor } from "../auth-state";
import { escapeHtml } from "../lib/escape";
import { gameArt } from "../lib/game-art";
import { gameHasBackups, gameOf, isFarming } from "../lib/games";
import { t, tf, type LocaleKey } from "../lib/i18n";
import { icon } from "../lib/icons";
import { jumpTo } from "../lib/navigate";
import { INVITE_CARD_TEXT, problemText } from "./GamePanels";
import { mountSleepCard } from "./SleepCard";
import { showToast } from "./Toast";
import type { BackupInfo, ServerWithStatus, StartProblem } from "../types";

/**
 * The simple view of one server: is it on, who is there, how do friends get
 * in, and a copy of the world for when something goes wrong.
 *
 * Those are the four things a first server is about. The overview with its
 * graphs is still there in the full view.
 */

const REFRESH_MS = 3000;

type Phase = "running" | "asleep" | "starting" | "stopping" | "stopped" | "problem";

const PHASES: Record<Phase, { title: LocaleKey; text: LocaleKey | null }> = {
  running: { title: "sh_running", text: "sh_running_sub" },
  asleep: { title: "sl_title", text: "sl_sub" },
  starting: { title: "sh_starting", text: "sh_starting_sub" },
  stopping: { title: "sh_stopping", text: null },
  stopped: { title: "sh_stopped", text: "sh_stopped_sub" },
  problem: { title: "sh_problem", text: null },
};

const messageOf = (err: unknown) => (err instanceof ApiError ? err.message : t("muvelet_sikertelen"));

export function renderSimpleHome(root: HTMLElement, serverId: string, onChanged: () => void): () => void {
  const perms = permissionsFor(serverId);
  const game = gameOf(serverId);
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** What was just asked for, until the server's own state catches up. */
  let asked: "starting" | "stopping" | null = null;
  let problem: StartProblem | null = null;
  let wasRunning: boolean | null = null;

  root.innerHTML = `
    <div class="sh">
      <section class="sh-status" id="sh-status">
        <span class="sh-pic" aria-hidden="true">${gameArt(game, 76)}<span class="sh-light"></span></span>
        <div class="sh-status-text" role="status">
          <h2 id="sh-title">${escapeHtml(t("betoltes"))}</h2>
          <p id="sh-text"></p>
        </div>
        <div class="sh-actions" id="sh-power" ${perms.console ? "" : "hidden"}></div>
      </section>
      <div class="sh-cards">
        <section class="sh-card" id="sh-players" ${isFarming(game) ? "hidden" : ""}>
          <span class="sh-icon">${icon("users", 20)}</span>
          <h3>${escapeHtml(t("sh_players"))}</h3>
          <div id="sh-names" class="sh-names"></div>
        </section>
        <section class="sh-card" id="sh-invite" ${perms.players ? "" : "hidden"}>
          <span class="sh-icon">${icon("globe", 20)}</span>
          <h3>${escapeHtml(t("sh_invite"))}</h3>
          <p>${escapeHtml(t(INVITE_CARD_TEXT[game]))}</p>
          <div class="sh-actions">
            <button type="button" class="btn btn-primary" id="sh-invite-btn">${escapeHtml(t("sh_open"))}</button>
          </div>
        </section>
        <section class="sh-card" id="sh-backup" ${perms.settings && gameHasBackups(game) ? "" : "hidden"}>
          <span class="sh-icon">${icon("copy", 20)}</span>
          <h3>${escapeHtml(t("sh_backup"))}</h3>
          <p>${escapeHtml(t("sh_backup_text"))}</p>
          <p class="sh-last" id="sh-last"></p>
          <div class="sh-actions">
            <button type="button" class="btn" id="sh-backup-btn">${escapeHtml(t("sh_backup_now"))}</button>
            <button type="button" class="btn btn-quiet" id="sh-backups">${escapeHtml(t("sh_backup_all"))}</button>
          </div>
        </section>
        <section class="sh-card" id="sh-sleep" hidden></section>
      </div>
    </div>`;

  const part = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;

  // --------------------------------------------------------------- on and off

  let drawn = "";

  function phaseOf(server: ServerWithStatus): Phase {
    if (asked === "stopping") return "stopping";
    if (server.running) {
      // Its first answer to "who is there" is the sign that it has loaded.
      // Without RCON a Minecraft server never answers, so there it is assumed.
      return server.players || (game === "minecraft" && !server.rcon.enabled) ? "running" : "starting";
    }
    if (asked === "starting") return "starting";
    if (server.asleep) return "asleep";
    return problem ? "problem" : "stopped";
  }

  function draw(server: ServerWithStatus) {
    const phase = phaseOf(server);
    const names = server.running ? (server.players?.names ?? []) : [];
    const key = JSON.stringify([phase, problem, names, server.players?.online, server.running]);
    if (key === drawn) return;
    drawn = key;

    const { title } = PHASES[phase];
    // Only the page is up then; the farm is started on it.
    const text = phase === "running" && isFarming(game) ? "fs_running" : PHASES[phase].text;
    part("sh-status").dataset.phase = phase;
    part("sh-title").textContent = t(title);
    part("sh-text").textContent =
      problem && phase === "problem" ? problemText(game, problem) : text ? t(text) : "";

    const busy = asked !== null ? "disabled" : "";
    const power = part("sh-power");
    power.innerHTML = server.running
      ? `<button type="button" class="btn btn-big" data-do="restart" ${busy}>${escapeHtml(t("utemezes_ujrainditas"))}</button>
         <button type="button" class="btn btn-big btn-danger" data-do="stop" ${busy}>${icon("stop", 16)} ${escapeHtml(t("utemezes_leallitas"))}</button>`
      : `${phase === "asleep" ? `<button type="button" class="btn btn-big" data-do="stop" ${busy}>${escapeHtml(t("utemezes_leallitas"))}</button>` : ""}
         ${phase === "problem" ? `<button type="button" class="btn btn-big" data-do="console">${escapeHtml(t("sh_console"))}</button>` : ""}
         <button type="button" class="btn btn-big btn-primary" data-do="start" ${busy}>${icon("play", 16)} ${escapeHtml(t("utemezes_inditas"))}</button>`;
    power.querySelectorAll<HTMLButtonElement>("[data-do]").forEach((button) => {
      button.onclick = () => void press(button.dataset.do!);
    });

    part("sh-names").innerHTML =
      names.length > 0
        ? names.map((name) => `<span class="sh-name">${escapeHtml(name)}</span>`).join("")
        : // Valheim says how many are in, but not who.
          `<p>${escapeHtml(
            server.running && server.players?.online ? tf("sh_count", { n: server.players.online }) : t("sh_nobody")
          )}</p>`;
  }

  const drawSleep = perms.settings ? mountSleepCard(part("sh-sleep"), serverId) : () => undefined;

  async function press(what: string) {
    if (what === "console") return jumpTo({ serverId, tab: "console" });
    asked = what === "start" ? "starting" : "stopping";
    problem = null;
    wasRunning = null;
    await refresh();
    try {
      if (what === "start") await api.startServer(serverId);
      else if (what === "stop") await api.stopServer(serverId);
      else await api.restartServer(serverId);
    } catch (err) {
      showToast(messageOf(err), "error");
    }
    asked = null;
    await refresh();
    onChanged();
  }

  async function refresh() {
    if (disposed) return;
    if (timer) clearTimeout(timer);
    try {
      const server = await api.getServer(serverId);
      // Asked once per stop: the reason is in the log and will not change.
      if (!asked && !server.running && wasRunning !== false) {
        problem = await api.startProblem(serverId).catch(() => null);
      }
      if (server.running) problem = null;
      if (!asked) wasRunning = server.running;
      if (!disposed) {
        draw(server);
        drawSleep(server);
      }
    } catch {
      // The next round asks again.
    }
    if (disposed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void refresh(), REFRESH_MS);
  }

  // ------------------------------------------------------------------ backups

  function drawLast(backups: BackupInfo[]) {
    const newest = backups
      .map((backup) => backup.createdAt)
      .sort()
      .pop();
    part("sh-last").textContent = newest ? tf("sh_backup_last", { when: new Date(newest).toLocaleString() }) : "";
  }

  if (perms.settings && gameHasBackups(game)) {
    api
      .listBackups(serverId)
      .then((backups) => {
        if (!disposed) drawLast(backups);
      })
      .catch(() => undefined);
    const button = part<HTMLButtonElement>("sh-backup-btn");
    button.onclick = async () => {
      button.disabled = true;
      button.textContent = t("sh_backup_busy");
      try {
        const backup = await api.createBackup(serverId);
        showToast(backup.skipped?.length ? tf("sh_skipped", { n: backup.skipped.length }) : t("mentes_elkeszult"));
        if (!disposed) drawLast([backup]);
      } catch (err) {
        showToast(messageOf(err), "error");
      }
      button.disabled = false;
      button.textContent = t("sh_backup_now");
    };
    part("sh-backups").onclick = () => jumpTo({ serverId, tab: "settings", focus: "backups" });
  }
  part("sh-invite-btn").onclick = () => jumpTo({ serverId, tab: "connection" });

  void refresh();

  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
  };
}
