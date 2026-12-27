import { escapeHtml } from "../lib/escape";
import { t, type LocaleKey } from "../lib/i18n";
import type { Game } from "../types";

/**
 * Five pointers at the simple view, shown once and skippable at any point.
 *
 * It points at the real buttons rather than at pictures of them, so whatever
 * somebody remembers from it is where they will look for it.
 */

const WANTED_KEY = "mc-dashboard-tour";
const GAP = 12;

const STEPS: { target: string; title: LocaleKey; text: LocaleKey; valheim?: LocaleKey }[] = [
  { target: "#sh-power", title: "tour_power", text: "tour_power_text" },
  { target: "#sh-players", title: "sh_players", text: "tour_players_text", valheim: "tour_vh_players_text" },
  { target: "#sh-invite", title: "sh_invite", text: "tour_invite_text", valheim: "tour_vh_invite_text" },
  { target: "#sh-backup", title: "sh_backup", text: "tour_backup_text" },
  { target: "#sidebar-mode", title: "tour_full", text: "tour_full_text", valheim: "tour_vh_full_text" },
];

/**
 * Asks for the tour the next time the simple view opens.
 *
 * Kept as a wish rather than started on the spot: the view it points at still
 * has to be opened, and a reload in between should not lose it. Without `again`
 * somebody who has already seen it is left alone.
 */
export function requestTour(again = false): void {
  if (again || localStorage.getItem(WANTED_KEY) === null) localStorage.setItem(WANTED_KEY, "wanted");
}

export const tourWanted = () => localStorage.getItem(WANTED_KEY) === "wanted";

/** Starts it, and returns what takes it down when the page is left. */
export function startTour(game: Game): () => void {
  const overlay = document.createElement("div");
  overlay.className = "tour";
  overlay.innerHTML = `
    <div class="tour-hole"></div>
    <div class="tour-box" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <h3 id="tour-title"></h3>
      <p id="tour-text" aria-live="polite"></p>
      <div class="tour-foot">
        <span class="tour-count"></span>
        <button type="button" class="btn btn-quiet" id="tour-skip">${escapeHtml(t("tour_skip"))}</button>
        <button type="button" class="btn btn-primary" id="tour-next"></button>
      </div>
    </div>`;
  const hole = overlay.querySelector<HTMLElement>(".tour-hole")!;
  const box = overlay.querySelector<HTMLElement>(".tour-box")!;
  const skip = overlay.querySelector<HTMLButtonElement>("#tour-skip")!;
  const next = overlay.querySelector<HTMLButtonElement>("#tour-next")!;
  let step = 0;

  function place() {
    const rect = document.querySelector<HTMLElement>(STEPS[step].target)?.getBoundingClientRect();
    // On a phone the sidebar is closed, so its button has no place on screen;
    // the text still says what it needs to.
    const visible = rect !== undefined && rect.width > 0 && rect.right > 0 && rect.left < innerWidth;
    hole.hidden = !visible;
    overlay.classList.toggle("tour-dim", !visible);
    const { width, height } = box.getBoundingClientRect();
    let left = (innerWidth - width) / 2;
    let top = (innerHeight - height) / 2;
    if (visible) {
      hole.style.left = `${rect.left - 6}px`;
      hole.style.top = `${rect.top - 6}px`;
      hole.style.width = `${rect.width + 12}px`;
      hole.style.height = `${rect.height + 12}px`;
      left = rect.left + rect.width / 2 - width / 2;
      top = rect.bottom + GAP;
      if (top + height > innerHeight - GAP) top = rect.top - height - GAP;
    }
    box.style.left = `${Math.max(GAP, Math.min(left, innerWidth - width - GAP))}px`;
    box.style.top = `${Math.max(GAP, Math.min(top, innerHeight - height - GAP))}px`;
  }

  function show() {
    const { target, title, text, valheim } = STEPS[step];
    document.querySelector(target)?.scrollIntoView({ block: "nearest" });
    overlay.querySelector("#tour-title")!.textContent = t(title);
    overlay.querySelector("#tour-text")!.textContent = t((game === "valheim" && valheim) || text);
    overlay.querySelector(".tour-count")!.textContent = `${step + 1} / ${STEPS.length}`;
    const last = step === STEPS.length - 1;
    next.textContent = t(last ? "tour_done" : "tour_next");
    skip.hidden = last;
    place();
    next.focus({ preventScroll: true });
  }

  function remove() {
    window.removeEventListener("resize", place);
    window.removeEventListener("scroll", place, true);
    document.removeEventListener("keydown", onKey, true);
    overlay.remove();
  }

  function finish() {
    localStorage.setItem(WANTED_KEY, "seen");
    remove();
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      finish();
    } else if (e.key === "Tab") {
      // Two buttons; the page behind is covered and should not take the focus.
      e.preventDefault();
      (document.activeElement === next && !skip.hidden ? skip : next).focus();
    }
  }

  next.onclick = () => {
    if (step === STEPS.length - 1) return finish();
    step++;
    show();
  };
  skip.onclick = finish;
  window.addEventListener("resize", place);
  window.addEventListener("scroll", place, true);
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(overlay);
  show();
  return remove;
}
