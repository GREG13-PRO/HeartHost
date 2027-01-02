import { getLanguage } from "./i18n";
import { HUNGARIAN } from "./server-texts-hu";

/**
 * Messages of the backend, for readers who do not speak Hungarian.
 *
 * Translated here rather than where they are written, because many are kept:
 * the audit log and the snapshots hold sentences from long before anybody
 * chose a language, and one panel can be read by people of several.
 * Languages other than Hungarian get English.
 */
interface Pattern {
  /** The longest fixed piece, to rule most texts out without the expression. */
  piece: string;
  match: RegExp;
  /** Which placeholder each group is. */
  order: number[];
  english: string;
}

let exact: Map<string, string> | null = null;
let patterns: Pattern[] = [];
let loading: Promise<void> | null = null;

const quote = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Fetched only when needed; a failure leaves the texts as they came. */
export function loadServerTexts(): Promise<void> {
  if (getLanguage() === "hu" || exact) return Promise.resolve();
  loading ??= import("./server-texts-en").then(
    ({ ENGLISH }) => {
      const found = new Map<string, string>();
      for (const [hungarian, english] of ENGLISH) {
        const pieces = hungarian.split(/\{\d\}/);
        if (pieces.length === 1) {
          found.set(hungarian, english);
          continue;
        }
        patterns.push({
          piece: pieces.reduce((a, b) => (b.length > a.length ? b : a)),
          match: new RegExp(`^${pieces.map(quote).join("([\\s\\S]*?)")}$`),
          order: [...hungarian.matchAll(/\{(\d)\}/g)].map((m) => Number(m[1])),
          english,
        });
      }
      // The most telling first: "{0} leállt." would also take a longer sentence that ends so.
      patterns.sort((a, b) => b.match.source.length - a.match.source.length);
      exact = found;
    },
    () => {
      loading = null;
    }
  );
  return loading;
}

/** An error in Hungarian, where the backend only has it in English. */
export function inHungarian(text: string): string {
  for (const [english, hungarian] of HUNGARIAN) {
    if (english === text) return hungarian;
    const at = english.indexOf("{0}");
    if (at < 0) continue;
    const [before, after] = [english.slice(0, at), english.slice(at + 3)];
    if (text.length >= before.length + after.length && text.startsWith(before) && text.endsWith(after)) {
      return hungarian.replace("{0}", () => text.slice(before.length, text.length - after.length));
    }
  }
  return text;
}

export function serverText(text: string): string {
  if (!exact || getLanguage() === "hu" || text.length > 4000) return text;
  const whole = exact.get(text);
  if (whole !== undefined) return whole;
  for (const { piece, match, order, english } of patterns) {
    if (!text.includes(piece)) continue;
    const found = match.exec(text);
    if (!found) continue;
    // What is filled in can be a message too: "hiba: A szerver nem fut".
    const values = new Map(order.map((n, i) => [n, serverText(found[i + 1])]));
    return english.replace(/\{(\d)\}/g, (_, n: string) => values.get(Number(n)) ?? "");
  }
  return text;
}

/** Every text in an answer, however deep. */
export function serverTexts<T>(answer: T): T {
  if (!exact || getLanguage() === "hu") return answer;
  if (typeof answer === "string") return serverText(answer) as T;
  if (Array.isArray(answer)) return answer.map(serverTexts) as T;
  if (answer && typeof answer === "object") {
    return Object.fromEntries(Object.entries(answer).map(([key, value]) => [key, serverTexts(value)])) as T;
  }
  return answer;
}

/** The backend's own lines among the server's output. */
export const consoleText = (output: string): string =>
  output.replace(/\n\[dashboard\] [^\n]*\n|^\[…[^\]\n]*…\]\n/g, (line) => serverText(line));
