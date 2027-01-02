import { api, ApiError } from "../api";
import { permissionsFor } from "../auth-state";
import { escapeHtml } from "../lib/escape";
import { gameOf } from "../lib/games";
import { t, tf, type LocaleKey } from "../lib/i18n";
import { icon } from "../lib/icons";
import { showToast } from "./Toast";
import type { AccessLists, RouterState, TunnelState } from "../types";

/**
 * Everything it takes to get a friend onto the server, on one screen: which
 * address to send them, and whether the server will let them in.
 *
 * Those two are the whole of "how do we play together", and they used to be
 * spread over the connection checks, the access lists and a third-party site.
 */

const POLL_MS = 3000;
const SLOW_POLL_MS = 8000;
export const PLAYER_NAME_RE = /^[A-Za-z0-9_]{3,16}$/;
/** Names on Xbox, which is what phones play with. As in the backend. */
export const GAMERTAG_RE = /^[\p{L}\p{N}][\p{L}\p{N} _'#-]{0,19}$/u;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const messageOf = (err: unknown) => (err instanceof ApiError ? err.message : t("nem_sikerult"));

/** Codes the backend sends; anything else is already a sentence. */
const TUNNEL_PROBLEMS: Record<string, LocaleKey> = {
  refused: "tun_refused",
  expired: "tun_expired",
  email: "tun_email",
  limit: "tun_limit",
  forgotten: "tun_forgotten",
  stopped: "tun_stopped",
  late: "tun_late",
};

/**
 * Lets somebody in by name, and says whether that worked.
 *
 * The server looks the name up at Mojang and only prints the outcome on its
 * console, so the list is read back until the name shows up on it.
 */
export async function allowPlayer(serverId: string, name: string): Promise<boolean> {
  await api.playerAction(serverId, name, "whitelist_add");
  for (let attempt = 0; attempt < 10; attempt++) {
    await sleep(600);
    const { whitelist } = await api.getAccessLists(serverId);
    if (whitelist.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) return true;
  }
  return false;
}

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Only a page served over https or from this machine may use the clipboard
    // directly; a dashboard opened by its network address is neither.
    const box = document.createElement("textarea");
    box.value = text;
    document.body.appendChild(box);
    box.select();
    document.execCommand("copy");
    box.remove();
  }
  showToast(t("inv_copied"));
}

export function addressRow(label: string, address: string): string {
  return `
    <div class="inv-row">
      <span class="inv-label">${escapeHtml(label)}</span>
      <code class="inv-address">${escapeHtml(address)}</code>
      <button type="button" class="btn" data-copy="${escapeHtml(address)}">${icon("copy", 14)} ${escapeHtml(t("inv_copy"))}</button>
    </div>`;
}

/** Makes every copy button inside work, including ones drawn later. */
export function copyOnClick(panel: HTMLElement): void {
  panel.addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>("[data-copy]");
    if (button) void copy(button.dataset.copy!);
  });
}

interface FarOptions {
  /** The address, laid out the way the game asks for it. */
  rows(address: string, phoneAddress?: string | null): string;
  /** Set where phones get an address of their own, which may come later. */
  phones?: boolean;
  /** Fills in what to do about the router instead. */
  router(box: HTMLElement): void;
  /** What to know about this way in. */
  note?: string;
}

/** Getting a public address from playit.gg, and showing it once there is one. */
export function renderFar(far: HTMLElement, serverId: string, options: FarOptions): () => void {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let drawn = "";

  function drawFar(tunnel: TunnelState, supported: boolean) {
    // Redrawing on every poll would close the details and drop the tick.
    const key = JSON.stringify([tunnel.running, tunnel.claimed, tunnel.claimUrl, tunnel.address, tunnel.phoneAddress, tunnel.paused, tunnel.problem]);
    if (key === drawn) return;
    drawn = key;

    const problem = tunnel.problem
      ? `<p class="error-text">${escapeHtml(
          tunnel.problem in TUNNEL_PROBLEMS ? t(TUNNEL_PROBLEMS[tunnel.problem]) : tunnel.problem
        )}</p>`
      : "";
    const note = options.note ? `<p class="inv-note">${escapeHtml(options.note)}</p>` : "";
    const waiting = (text: string) => `<p class="inv-wait"><span class="spinner"></span>${escapeHtml(text)}</p>`;
    const forget = tunnel.claimed
      ? `<button type="button" class="btn" id="inv-forget">${escapeHtml(t("alagut_lecsatolas"))}</button>`
      : "";
    const router = `
      <details class="inv-more"><summary>${escapeHtml(t("inv_router"))}</summary>
        <div class="inv-router"></div>
      </details>`;
    const controls = `
      <div class="inv-actions">
        <button type="button" class="btn" id="inv-off">${escapeHtml(t("inv_off"))}</button>${forget}
      </div>`;
    const heading = `<h4>${escapeHtml(t("inv_far"))}</h4>`;

    if (!supported) {
      far.innerHTML = `${heading}<p class="inv-note">${escapeHtml(t("alagut_nem_tamogatott"))}</p>${router}`;
    } else if (tunnel.paused) {
      far.innerHTML =
        (tunnel.address ? options.rows(tunnel.address, tunnel.phoneAddress) : heading) +
        `<p class="inv-note">${escapeHtml(t("tun_paused"))}</p>` +
        problem + note + controls;
    } else if (tunnel.address) {
      far.innerHTML = options.rows(tunnel.address, tunnel.phoneAddress) + problem + note + controls;
    } else if (tunnel.claimUrl) {
      far.innerHTML = `
        ${heading}
        <p>${escapeHtml(t("inv_claim"))}</p>
        <a class="btn btn-primary" href="${escapeHtml(tunnel.claimUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("inv_open"))}</a>
        ${waiting(t("inv_waiting"))}${controls}`;
    } else if (tunnel.running) {
      far.innerHTML = heading + (problem || waiting(t("inv_asking"))) + controls;
    } else {
      // Starting this runs someone else's program and puts the server on the
      // internet, so what it does is said first and has to be agreed to.
      far.innerHTML = `
        ${heading}
        <p>${escapeHtml(t("inv_far_text"))}</p>
        ${problem}${note}
        <p class="inv-note">${escapeHtml(t("alagut_figyelmeztetes"))}</p>
        <label class="checkbox-row inv-accept">
          <input type="checkbox" id="inv-accept" /><span>${escapeHtml(t("alagut_elfogadom"))}</span>
        </label>
        <div class="inv-actions">
          <button type="button" class="btn btn-primary" id="inv-get" disabled>${escapeHtml(t("inv_get"))}</button>${forget}
        </div>
        ${router}`;
    }

    const routerBox = far.querySelector<HTMLElement>(".inv-router");
    if (routerBox) options.router(routerBox);

    const get = far.querySelector<HTMLButtonElement>("#inv-get");
    const accept = far.querySelector<HTMLInputElement>("#inv-accept");
    if (get && accept) accept.onchange = () => (get.disabled = !accept.checked);

    const act = (button: HTMLButtonElement | null, call: () => Promise<TunnelState>, busyText?: string) => {
      if (!button) return;
      button.onclick = async () => {
        button.disabled = true;
        if (busyText) button.textContent = busyText;
        try {
          await call();
        } catch (err) {
          showToast(messageOf(err), "error");
        }
        // Drawn afresh even when nothing changed, to give the button back.
        drawn = "";
        void pollFar();
      };
    };
    act(get, () => api.startTunnel(serverId), t("inv_getting"));
    act(far.querySelector<HTMLButtonElement>("#inv-off"), () => api.stopTunnel(serverId));
    act(far.querySelector<HTMLButtonElement>("#inv-forget"), () => api.resetTunnel(serverId));
  }

  async function pollFar() {
    if (disposed) return;
    if (timer) clearTimeout(timer);
    let wait = POLL_MS;
    try {
      const { tunnel, supported } = await api.getTunnel(serverId);
      if (disposed) return;
      drawFar(tunnel, supported);
      const coming = tunnel.running && (!tunnel.address || Boolean(options.phones && !tunnel.phoneAddress && !tunnel.problem));
      // With an address it only changes when the server starts or stops.
      if (!coming) wait = tunnel.paused || tunnel.address ? SLOW_POLL_MS : 0;
    } catch {
      // Asked again below.
    }
    if (wait && !disposed) timer = setTimeout(() => void pollFar(), wait);
  }

  void pollFar();
  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
  };
}

const ROUTER_PROBLEMS: Record<NonNullable<RouterState["problem"]>, LocaleKey> = {
  none: "rt_none",
  shared: "rt_shared",
  taken: "rt_taken",
  refused: "rt_refused",
};

/** Has the program ask the router itself, and says what to do if that fails. */
export function renderRouter(
  box: HTMLElement,
  serverId: string,
  options: { byHand: string; rows(address: string): string }
): void {
  const byHand = `
    <details class="inv-by-hand"><summary>${escapeHtml(t("rt_by_hand"))}</summary>
      <p class="inv-note">${escapeHtml(options.byHand)}</p>
    </details>`;

  function draw(state: RouterState) {
    if (!box.isConnected) return;
    box.innerHTML = state.open
      ? `<p>${escapeHtml(t("rt_open"))}</p>
         ${state.address ? options.rows(state.address) : ""}
         <div class="inv-actions"><button type="button" class="btn">${escapeHtml(t("rt_close"))}</button></div>`
      : `<p>${escapeHtml(t("rt_text"))}</p>
         ${state.problem ? `<p class="error-text" role="alert">${escapeHtml(t(ROUTER_PROBLEMS[state.problem]))}</p>` : ""}
         <div class="inv-actions"><button type="button" class="btn btn-primary">${escapeHtml(t("rt_button"))}</button></div>
         ${byHand}`;
    const button = box.querySelector<HTMLButtonElement>("button")!;
    button.onclick = async () => {
      button.disabled = true;
      if (!state.open) button.textContent = t("rt_busy");
      try {
        draw(await api.setRouter(serverId, !state.open));
      } catch (err) {
        showToast(messageOf(err), "error");
        draw(state);
      }
    };
  }

  const none: RouterState = { open: false, address: null, problem: null };
  void api.getRouter(serverId).then(draw, () => draw(none));
}

/** Whether people come in from phones: not at all, as well, or nobody else does. */
type Phones = "none" | "too" | "only";

/** Who may join: everybody, or the ones on the list, which is kept here. */
export function renderWho(who: HTMLElement, serverId: string, phones: Phones): () => void {
  let disposed = false;

  function drawWho(access: AccessLists) {
    who.hidden = !access.supported;
    if (!access.supported) return;
    const only = access.whitelistEnforced;
    const names = access.whitelist
      .map(
        ({ name }) => `
        <li>
          <span>${escapeHtml(name)}</span>
          <button type="button" class="btn" data-remove="${escapeHtml(name)}">${escapeHtml(t("eltavolitas"))}</button>
        </li>`
      )
      .join("");
    who.innerHTML = `
      <h3>${escapeHtml(t("inv_who"))}</h3>
      <div class="segmented inv-mode">
        <button type="button" class="segment ${only ? "active" : ""}" data-only="1" aria-pressed="${only}">${escapeHtml(t("inv_listed"))}</button>
        <button type="button" class="segment ${only ? "" : "active"}" data-only="" aria-pressed="${!only}">${escapeHtml(t("inv_anyone"))}</button>
      </div>
      ${
        only
          ? `
        ${names ? `<ul class="inv-names">${names}</ul>` : `<p class="inv-note">${escapeHtml(t("inv_list_empty"))}</p>`}
        <form class="inv-add">
          ${
            phones === "too"
              ? `<select id="inv-from" aria-label="${escapeHtml(t("inv_plays_on"))}">
                   <option value="pc">${escapeHtml(t("inv_on_pc"))}</option>
                   <option value="phone">${escapeHtml(t("inv_on_phone"))}</option>
                 </select>`
              : ""
          }
          <input id="inv-name" maxlength="20" autocomplete="off" spellcheck="false"
                 placeholder="Steve" aria-label="${escapeHtml(t("inv_who"))}" />
          <button class="btn btn-primary">${escapeHtml(t("hozzaadas"))}</button>
        </form>
        ${phones === "none" ? "" : `<p class="inv-note">${escapeHtml(t("be_name"))}</p>`}
        <p class="error-text" id="inv-error" role="alert"></p>`
          : `<p class="inv-note">${escapeHtml(t("inv_anyone_warn"))}</p>`
      }`;

    who.querySelectorAll<HTMLButtonElement>("[data-only]").forEach((button) => {
      button.onclick = async () => {
        if (Boolean(button.dataset.only) === only) return;
        await api
          .setWhitelistMode(serverId, Boolean(button.dataset.only))
          .catch((err) => showToast(messageOf(err), "error"));
        await loadWho();
      };
    });

    const say = (text: string) => {
      const line = who.querySelector<HTMLElement>("#inv-error");
      if (line) line.textContent = text;
    };
    const explain = (err: unknown) =>
      err instanceof ApiError && err.status === 409 ? t("inv_need_running") : messageOf(err);

    who.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((button) => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          const name = button.dataset.remove!;
          // Only those from a phone have a dot in front of their name.
          if (phones === "only" || name.startsWith(".")) await api.allowPhone(serverId, name, false);
          else await api.playerAction(serverId, name, "whitelist_remove");
          await sleep(500);
          await loadWho();
        } catch (err) {
          button.disabled = false;
          say(explain(err));
        }
      };
    });

    const form = who.querySelector<HTMLFormElement>(".inv-add");
    if (!form) return;
    const input = form.querySelector<HTMLInputElement>("#inv-name")!;
    const button = form.querySelector<HTMLButtonElement>("button")!;
    const from = form.querySelector<HTMLSelectElement>("#inv-from");
    form.onsubmit = async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      const phone = phones === "only" || from?.value === "phone";
      if (!(phone ? GAMERTAG_RE : PLAYER_NAME_RE).test(name)) return say(t(phone ? "be_name" : "wz_player_bad"));
      say("");
      button.disabled = true;
      try {
        if (await (phone ? api.allowPhone(serverId, name, true) : allowPlayer(serverId, name))) {
          await loadWho();
          const again = who.querySelector<HTMLSelectElement>("#inv-from");
          if (again && phone) again.value = "phone";
          who.querySelector<HTMLInputElement>("#inv-name")?.focus();
          return;
        }
        say(tf(phone ? "be_unknown" : "inv_unknown", { name }));
      } catch (err) {
        say(explain(err));
      }
      button.disabled = false;
    };
  }

  async function loadWho() {
    try {
      const access = await api.getAccessLists(serverId);
      if (!disposed) drawWho(access);
    } catch (err) {
      if (disposed) return;
      who.hidden = false;
      who.innerHTML = `<p class="error-text">${escapeHtml(messageOf(err))}</p>`;
    }
  }

  void loadWho();
  return () => (disposed = true);
}

/** For the games people join by address: Minecraft, and Terraria with a password. */
export function renderInvitePanel(root: HTMLElement, serverId: string): () => void {
  const terraria = gameOf(serverId) === "terraria";
  const perms = permissionsFor(serverId);
  let disposed = false;
  let disposeFar: (() => void) | null = null;
  let disposeWho: (() => void) | null = null;

  root.innerHTML = `
    <div class="inv">
      <section class="inv-card">
        <h3>${escapeHtml(t(terraria ? "tr_invite" : "inv_address"))}</h3>
        <div id="inv-near"><p class="inv-note">${escapeHtml(t("betoltes"))}</p></div>
        <div id="inv-far"></div>
        <p class="inv-note">${escapeHtml(t(terraria ? "tr_how" : "inv_how"))}</p>
      </section>
      <section class="inv-card" id="inv-phones" hidden></section>
      <section class="inv-card" id="inv-who" hidden></section>
    </div>`;
  const near = root.querySelector<HTMLElement>("#inv-near")!;
  const far = root.querySelector<HTMLElement>("#inv-far")!;
  const who = root.querySelector<HTMLElement>("#inv-who")!;

  copyOnClick(root.querySelector<HTMLElement>(".inv")!);

  // ------------------------------------------------------------- addresses

  let port = 25565;
  let lan: string | null = null;
  /** Where phones come in, on a server that takes them too. */
  let phonePort: number | null = null;

  /** Phones ask for the address and the port one after the other. */
  const phoneRows = (label: LocaleKey, host: string, at: string) =>
    addressRow(t(label), host) + addressRow(t("port"), at);

  function drawPhones(far?: string | null) {
    if (!phonePort) return;
    const box = root.querySelector<HTMLElement>("#inv-phones")!;
    const [host, at = "19132"] = far?.split(":") ?? [];
    box.hidden = false;
    box.innerHTML = `
      <h3>${escapeHtml(t("inv_phones"))}</h3>
      ${lan ? phoneRows("inv_lan", lan, String(phonePort)) : ""}
      ${host ? phoneRows("inv_far", host, at) : ""}
      <p class="inv-note">${escapeHtml(t("be_how"))}</p>
      ${host ? `<p class="inv-note">${escapeHtml(t("be_far_note"))}</p>` : ""}`;
  }

  // "This computer" is only true when the page comes from the machine the
  // server is on; from a phone it would be an address that leads nowhere.
  const here = ["localhost", "127.0.0.1"].includes(location.hostname);

  /** Terraria asks for the address and the port one after the other. */
  async function loadNearTerraria() {
    const { address, password } = await api.getGame(serverId);
    if (disposed || !address?.port) return;
    port = address.port;
    lan = address.lan;
    near.innerHTML =
      (here ? addressRow(t("inv_here"), "localhost") : "") +
      (lan ? addressRow(t("inv_lan"), lan) : "") +
      addressRow(t("port"), String(port)) +
      addressRow(t("jelszo"), password ?? "");
  }

  /** The public address, which has a port of its own. */
  function farRows(address: string): string {
    if (!terraria) return addressRow(t("inv_far"), address);
    const [host, farPort = "7777"] = address.split(":");
    return addressRow(t("inv_far"), host) + addressRow(t("port"), farPort);
  }

  async function loadNear() {
    try {
      if (terraria) return await loadNearTerraria();
      const [report, server] = await Promise.all([api.diagnoseConnection(serverId), api.getServer(serverId)]);
      if (disposed) return;
      phonePort = server.bedrock?.port ?? null;
      port = report.port;
      lan = report.lanAddress;
      const suffix = port === 25565 ? "" : `:${port}`;
      near.innerHTML =
        (here ? addressRow(t("inv_here"), `localhost${suffix}`) : "") +
        (lan ? addressRow(t("inv_lan"), `${lan}${suffix}`) : "");
      drawPhones();
    } catch (err) {
      if (!disposed) near.innerHTML = `<p class="error-text">${escapeHtml(messageOf(err))}</p>`;
    }
  }

  // The router instructions name this machine's address, so that comes first.
  void loadNear().then(() => {
    if (disposed) return;
    // Terraria's password is what keeps strangers out; it has no list of names.
    if (perms.players && !terraria) disposeWho = renderWho(who, serverId, phonePort ? "too" : "none");
    if (!perms.settings) return;
    disposeFar = renderFar(far, serverId, {
      rows: (address, phoneAddress) => {
        drawPhones(phoneAddress);
        return farRows(address);
      },
      phones: phonePort !== null,
      router: (box) => {
        const address = lan ?? "—";
        const ports = `TCP ${port}, TCP ${phonePort}, UDP ${phonePort}`;
        const text = phonePort ? tf("inv_router_ports", { ports, address }) : tf("inv_router_text", { port, address });
        box.innerHTML = `<p class="inv-note">${escapeHtml(text)}</p>`;
      },
    });
  });
  return () => {
    disposed = true;
    disposeFar?.();
    disposeWho?.();
  };
}
