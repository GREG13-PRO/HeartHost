import { api } from "../api";
import { isAdmin } from "../auth-state";
import { CATEGORIES, searchCatalog, type CatalogGame, type Category, type Status } from "../lib/catalog";
import { escapeHtml } from "../lib/escape";
import { catalogArt } from "../lib/game-art";
import { t, type LocaleKey } from "../lib/i18n";
import { icon } from "../lib/icons";
import { openWizardWith } from "./WizardView";
import type { Game } from "../types";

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

/** All the games in one place: search, categories, and which can be made now. */
export function renderCatalog(root: HTMLElement): () => void {
  let disposed = false;
  let category: Category | null = null;
  /** Where the other games' servers cannot run, only Minecraft can be made. */
  let offered = new Set<Game>(["minecraft"]);
  let untested = new Set<Game>();

  const chip = (id: Category | "", label: string) =>
    `<button type="button" class="cat-chip" data-category="${id}" aria-pressed="${id === ""}">${escapeHtml(label)}</button>`;
  root.innerHTML = `
    <div class="cat">
      <header class="wz-head">
        <h2>${escapeHtml(t("cat_title"))}</h2>
        <p>${escapeHtml(t("cat_sub"))}</p>
      </header>
      <div class="cat-search">
        ${icon("search", 18)}
        <input type="search" id="cat-search" autocomplete="off" spellcheck="false"
             placeholder="${escapeHtml(t("cat_search"))}" aria-label="${escapeHtml(t("cat_search"))}" />
      </div>
      <div class="cat-chips" role="group" aria-label="${escapeHtml(t("cat_categories"))}">
        ${chip("", t("osszes"))}${CATEGORIES.map((id) => chip(id, t(CATEGORY_LABEL[id]))).join("")}
      </div>
      <div class="cat-list" id="cat-list" aria-live="polite"></div>
    </div>`;
  const search = root.querySelector<HTMLInputElement>("#cat-search")!;
  const box = root.querySelector<HTMLElement>("#cat-list")!;

  function card(entry: CatalogGame): string {
    const here = entry.game !== undefined && offered.has(entry.game);
    const status = entry.status === "ready" && !here ? t("cat_windows") : t(STATUS_LABEL[entry.status]);
    return `
      <article class="cat-card" data-status="${entry.status}">
        ${catalogArt(entry)}
        ${
          here && isAdmin()
            ? `<div>
                 <h3>${escapeHtml(entry.name)}</h3>
                 <p class="cat-kind">${escapeHtml(t(CATEGORY_LABEL[entry.category]))}</p>
                 ${untested.has(entry.game!) ? `<p class="cat-status">${escapeHtml(t("cat_untested"))}</p>` : ""}
               </div>
               <button type="button" class="btn btn-soft" data-make="${entry.game}">${escapeHtml(t("wz_create"))}</button>`
            : `<div>
                 <h3>${escapeHtml(entry.name)}</h3>
                 <p class="cat-kind">${escapeHtml(t(CATEGORY_LABEL[entry.category]))}</p>
                 <p class="cat-status">${escapeHtml(status)}</p>
               </div>`
        }
      </article>`;
  }

  function draw() {
    const found = searchCatalog(search.value, category);
    box.innerHTML = found.length ? found.map(card).join("") : `<p class="cat-none">${escapeHtml(t("nincs_talalat"))}</p>`;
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
    if (button) openWizardWith(button.dataset.make as Game);
  };
  draw();

  // Only somebody who may make a server is told which ones this machine can.
  if (isAdmin()) {
    void api
      .gameOffers()
      .then(({ games }) => {
        if (disposed) return;
        offered = new Set<Game>(["minecraft", ...games.map((game) => game.id)]);
        untested = new Set<Game>(games.filter((game) => game.untested).map((game) => game.id));
        draw();
      })
      .catch(() => undefined);
  }
  return () => {
    disposed = true;
  };
}
