import type { Game } from "../types";
import { CATALOG, gameSlug, type CatalogGame, type Category } from "./catalog";
import { escapeHtml } from "./escape";

/**
 * A picture for every game: its own icon, over two colours and a simple shape.
 *
 * The icon comes through the backend (games/icons.ts), which fetches it from the
 * game's maker. What is drawn here is seen until then, and without internet. The
 * colours are also what lights a server's own pages (--g1 and --g2 in style.css).
 */

interface Art {
  from: string;
  to: string;
  /** On a 24-grid, in white. */
  shape: string;
  /** Tells the parts of a series apart. */
  tag?: string;
}

const line = (body: string) =>
  `<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;

const FOOTPRINT =
  '<path d="M12 21.5c-2.3 0-3.6-1.7-3.1-3.8l.7-3.1-4.8-5.9c-.7-1 .7-2 1.6-1.1l4.2 4.2.6-7.9c.1-1.3 1.5-1.3 1.6 0l.6 7.9 4.2-4.2c.9-.9 2.3.1 1.6 1.1l-4.8 5.9.7 3.1c.5 2.1-.8 3.8-3.1 3.8z"/>';
const TRACTOR = line(
  '<circle cx="7.5" cy="16" r="4"/><circle cx="18.5" cy="17.5" r="2.5"/><path d="M5 11.5V5.5h6l1.8 5.5h5.7a2 2 0 0 1 2 2v2M16 17.5h-4.5M17 11V7"/>'
);
const farming = (tag: string): Art => ({ from: "#7cb518", to: "#2f7d32", shape: TRACTOR, tag });

const CUBE =
  '<path d="M12 2.8l8.2 4.6L12 12 3.8 7.4z"/><path opacity=".78" d="M3.4 8.9l7.9 4.4v8.6l-7.9-4.5z"/><path opacity=".55" d="M20.6 8.9l-7.9 4.4v8.6l7.9-4.5z"/>';

const ART: Record<Game, Art> = {
  minecraft: { from: "#5fb84a", to: "#2c7a3f", shape: CUBE },
  "minecraft-bedrock": { from: "#4f8f6b", to: "#23574a", shape: CUBE },
  valheim: {
    from: "#4d9bb8",
    to: "#234a6b",
    shape: line('<circle cx="12" cy="12" r="9"/><path d="M12 3v5M12 16v5M3 12h5M16 12h5"/><circle cx="12" cy="12" r="3.4"/>'),
  },
  terraria: {
    from: "#37b39a",
    to: "#1c6e52",
    shape: '<path d="M12 2.5l5 5.8h-2.7l4.4 5h-3l3.3 4.2h-5.6v4h-2.8v-4H5l3.3-4.2h-3l4.4-5H7z"/>',
  },
  "core-keeper": {
    from: "#7a6cf0",
    to: "#3b2f9e",
    shape:
      '<path d="M12.5 2.5L8 8.6l4.5 12.9L17 8.6z"/><path opacity=".6" d="M5.6 11L3 14.6l3.4 6.6h3.2z"/><path opacity=".6" d="M18.6 12.5l2.6 3-2.8 5.7h-2.8z"/>',
  },
  palworld: {
    from: "#3fa9e8",
    to: "#1f63b8",
    shape:
      '<ellipse cx="5" cy="11.5" rx="2.1" ry="2.7"/><ellipse cx="9.3" cy="6.7" rx="2.2" ry="2.9"/><ellipse cx="14.7" cy="6.7" rx="2.2" ry="2.9"/><ellipse cx="19" cy="11.5" rx="2.1" ry="2.7"/><path d="M12 11.5c3 0 5.8 3.3 5.8 6 0 2-1.5 3-3.1 3-1.1 0-1.7-.5-2.7-.5s-1.6.5-2.7.5c-1.6 0-3.1-1-3.1-3 0-2.7 2.8-6 5.8-6z"/>',
  },
  "ark-sa": { from: "#26a7a0", to: "#12525f", shape: FOOTPRINT },
  "ark-se": { from: "#cf8b3a", to: "#7a4517", shape: FOOTPRINT },
  rust: {
    from: "#d9603b",
    to: "#8c2f1c",
    shape:
      '<path fill-rule="evenodd" d="M12 2.3l8.4 4.85v9.7L12 21.7l-8.4-4.85v-9.7zM12 7.8a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4z"/>',
  },
  "7-days-to-die": {
    from: "#c43b3b",
    to: "#5a1522",
    shape: '<path d="M20.5 14.8A9 9 0 0 1 9.2 3.5a9 9 0 1 0 11.3 11.3z"/>',
  },
  teamspeak: {
    from: "#5178e8",
    to: "#2a3f9d",
    shape: line(
      '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="13.5" width="4.2" height="6" rx="2"/><rect x="16.8" y="13.5" width="4.2" height="6" rx="2"/><path d="M19 19.5c0 1.5-2 2-4.5 2"/>'
    ),
  },
  "farming-17": farming("17"),
  "farming-19": farming("19"),
  "farming-22": farming("22"),
  "farming-25": farming("25"),
};

const NAMES = new Map(CATALOG.filter((entry) => entry.game).map((entry) => [entry.game!, entry.name]));

export const gameName = (game: Game): string => NAMES.get(game) ?? "Minecraft";

/** For a style attribute: everything inside can then use the game's colours. */
export const gameColours = (game: Game): string => `--g1:${ART[game].from};--g2:${ART[game].to}`;

export const gameShape = (game: Game): string =>
  `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">${ART[game].shape}</svg>`;

/** The ones that have arrived, so that drawing a page again does not blink. */
const arrived = new Set<string>();

function ownIcon(name: string): { state: string; img: string } {
  const slug = gameSlug(name);
  return {
    state: arrived.has(slug) ? " ga-real" : "",
    img: `<img class="ga-icon" data-icon="${slug}" src="/api/game-icons/${slug}" alt="" loading="lazy" draggable="false" />`,
  };
}

// These two do not bubble, so they are caught on their way down.
document.addEventListener(
  "load",
  ({ target }) => {
    if (!(target instanceof HTMLImageElement) || !target.dataset.icon) return;
    arrived.add(target.dataset.icon);
    target.parentElement?.classList.add("ga-real");
  },
  true
);
document.addEventListener(
  "error",
  ({ target }) => {
    if (!(target instanceof HTMLImageElement) || !target.dataset.icon) return;
    target.parentElement?.classList.remove("ga-real");
    target.remove();
  },
  true
);

/** Always next to the game's or the server's name, so it needs none itself. */
export function gameArt(game: Game, size = 40): string {
  const { tag } = ART[game];
  const { state, img } = ownIcon(gameName(game));
  return `<span class="ga${state}" style="--ga:${size}px;${gameColours(game)}" aria-hidden="true">${gameShape(game)}${img}${
    tag && size >= 36 ? `<span class="ga-tag">${tag}</span>` : ""
  }</span>`;
}

const letters = (name: string) =>
  name
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("");

/** The ones that cannot be made yet get their initials. */
export function catalogArt(entry: CatalogGame, size = 46): string {
  if (entry.game) return gameArt(entry.game, size);
  const { state, img } = ownIcon(entry.name);
  return `<span class="ga ga-quiet${state}" style="--ga:${size}px" aria-hidden="true"><span class="ga-text">${escapeHtml(
    letters(entry.name)
  )}</span>${img}</span>`;
}

export type { Category };
