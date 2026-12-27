import { api } from "../api";
import { isAdmin } from "../auth-state";
import {
  CATEGORIES,
  gameSlug,
  searchCatalog,
  type CatalogGame,
  type Category,
  type Status,
} from "../lib/catalog";
import { escapeHtml } from "../lib/escape";
import { catalogArt } from "../lib/game-art";
import { gameText } from "../lib/game-texts";
import { t, type LocaleKey } from "../lib/i18n";
import { icon } from "../lib/icons";
import { logoMark } from "../lib/logo";
import type { Game, GameOffer } from "../types";

const CATEGORY_LABEL: Record<Category, LocaleKey> = {
  survival: "cat_survival",
  building: "cat_building",
  shooter: "cat_shooter",
  driving: "cat_driving",
  voice: "cat_voice",
};

const STATUS_LABEL: Record<Status, LocaleKey> = {
  ready: "cat_ready",
  planned: "cat_planned",
  account: "cat_account",
  rent: "cat_rent",
  unknown: "cat_unknown",
};

/** What this machine can host, as the backend told it. */
export interface Offers {
  memoryMb: number;
  games: GameOffer[];
}

interface CatalogOptions {
  /** The first step of making a server, rather than a page to look around on. */
  making?: { first: boolean };
  choose: (game: Game, offers: Offers) => void;
}

/** All the games in one place: search, categories, and which can be made now. */
export function renderCatalog(root: HTMLElement, { making, choose }: CatalogOptions): () => void {
  let disposed = false;
  let category: Category | null = null;
  /** Null until the backend has said which servers can run here. */
  let offers: Offers | null = null;

  const chip = (id: Category | "", label: string) =>
    `<button type="button" class="cat-chip" data-category="${id}" aria-pressed="${id === ""}">${escapeHtml(label)}</button>`;
  root.innerHTML = `
    <div class="cat">
      <header class="wz-head">
        ${making?.first ? logoMark(52) : ""}
        <h2>${escapeHtml(t(making ? "wz_title" : "cat_title"))}</h2>
        <p>${escapeHtml(t(making ? "wz_game" : "cat_sub"))}</p>
      </header>
      <div class="cat-search">
        ${icon("search", 18)}
        <input type="search" id="cat-search" autocomplete="off" spellcheck="false"
             placeholder="${escapeHtml(t("cat_search"))}" aria-label="${escapeHtml(t("cat_search"))}" />
      </div>
      <div class="cat-chips" role="group" aria-label="${escapeHtml(t("cat_categories"))}">
        ${chip("", t("osszes"))}${CATEGORIES.map((id) => chip(id, t(CATEGORY_LABEL[id]))).join("")}
      </div>
      <div id="cat-list" aria-live="polite"></div>
    </div>`;
  const search = root.querySelector<HTMLInputElement>("#cat-search")!;
  const box = root.querySelector<HTMLElement>("#cat-list")!;

  function card(entry: CatalogGame): string {
    const { name, game, status } = entry;
    const offer = offers?.games.find((found) => found.id === game);
    const here = game === "minecraft" || offer !== undefined;
    const makeable = here && isAdmin();
    const note = makeable
      ? offer?.untested
        ? t("cat_untested")
        : ""
      : status !== "ready"
        ? t(STATUS_LABEL[status])
        : // Not known yet, and a wrong answer that corrects itself is worse than none.
          isAdmin() && !offers
          ? ""
          : t(here ? "cat_ready" : "cat_windows");
    return `
      <article class="cat-card" data-status="${status}">
        ${catalogArt(entry, 52)}
        <div>
          <h4>${escapeHtml(name)}</h4>
          <p class="cat-kind">${escapeHtml(t(CATEGORY_LABEL[entry.category]))}</p>
        </div>
        <p class="cat-text">${escapeHtml(gameText(gameSlug(name)))}</p>
        ${note ? `<p class="cat-status">${escapeHtml(note)}</p>` : ""}
        ${
          makeable
            ? `<button type="button" class="btn btn-soft" data-make="${game}" aria-label="${escapeHtml(`${t("wz_create")}: ${name}`)}">${escapeHtml(t("wz_create"))}</button>`
            : ""
        }
      </article>`;
  }

  const group = (title: LocaleKey, entries: CatalogGame[]) =>
    entries.length
      ? `<section>
           <h3 class="cat-group">${escapeHtml(t(title))} <span>${entries.length}</span></h3>
           <div class="cat-list">${entries.map(card).join("")}</div>
         </section>`
      : "";

  function draw() {
    const found = searchCatalog(search.value, category);
    box.innerHTML = found.length
      ? group("cat_ready", found.filter((entry) => entry.status === "ready")) +
        group("cat_later", found.filter((entry) => entry.status !== "ready"))
      : `<p class="cat-none">${escapeHtml(t("nincs_talalat"))}</p>`;
  }

  search.oninput = draw;
  root.querySelectorAll<HTMLButtonElement>("[data-category]").forEach((button) => {
    button.onclick = () => {
      category = (button.dataset.category || null) as Category | null;
      root
        .querySelectorAll("[data-category]")
        .forEach((other) => other.setAttribute("aria-pressed", String(other === button)));
      draw();
    };
  });
  box.onclick = (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>("[data-make]");
    if (button) choose(button.dataset.make as Game, offers ?? { memoryMb: 0, games: [] });
  };
  draw();

  // Only somebody who may make a server is told which ones this machine can.
  if (isAdmin()) {
    void api
      .gameOffers()
      // Without an answer it is Minecraft alone, which runs everywhere.
      .catch((): Offers => ({ memoryMb: 0, games: [] }))
      .then((found) => {
        if (disposed) return;
        offers = found;
        draw();
      });
  }
  return () => {
    disposed = true;
  };
}
