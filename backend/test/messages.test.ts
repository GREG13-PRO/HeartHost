import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";
import { ENGLISH } from "../../frontend/src/lib/server-texts-en";
import { HUNGARIAN as IN_HUNGARIAN } from "../../frontend/src/lib/server-texts-hu";
import { inLanguageOf } from "../src/webhooks/webhooks";

/**
 * The backend writes in Hungarian and the page translates, so a message that
 * nobody put into the page's list would reach everybody else in Hungarian.
 */
const HUNGARIAN =
  /[áéíóöőúüűÁÉÍÓÖŐÚÜŰ]|\b(nincs|hiba|szerver\w*|vagy|nem|ismeretlen|perc|futnia|sikertelen|kell|minden|parancs\w*|lett|csak|mentve|foglalt|hogy|van|az|egy|vannak|fut|napi|napra|heti|ehhez|legfeljebb|karakter|lehet|megszakadt|figyel|lag:|elindult|port foglalt)\b/i;

/** Written in the reader's language where it is made. */
const ELSEWHERE = ["sleep-texts.ts"];
/** Names that are kept as they are. */
const LEFT_ALONE = ["{0} teszt"];

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return files(full);
    return entry.name.endsWith(".ts") && !ELSEWHERE.includes(entry.name) ? [full] : [];
  });

const isSum = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;

/** The fixed pieces of a text, with null for whatever is filled in. */
function pieces(node: ts.Expression): (string | null)[] {
  if (ts.isParenthesizedExpression(node)) return pieces(node.expression);
  if (isSum(node)) return [...pieces(node.left), ...pieces(node.right)];
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.flatMap((span) => [null, span.literal.text])];
  }
  return [null];
}

test("every message of the backend has its English", () => {
  const known = new Set(ENGLISH.map(([hungarian]) => hungarian));
  const missing: string[] = [];
  let seen = 0;
  for (const file of files(path.join(__dirname, "../src"))) {
    const source = ts.createSourceFile(file, fs.readFileSync(file, "utf-8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if ((ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || isSum(node)) && !isSum(node.parent)) {
        let next = 0;
        const text = pieces(node).map((piece) => piece ?? `{${next++}}`).join("");
        if (HUNGARIAN.test(text)) {
          seen++;
          if (!known.has(text) && !LEFT_ALONE.includes(text)) missing.push(`${path.basename(file)}: ${text}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  assert.ok(seen > 300, `only ${seen} messages found`);
  assert.deepEqual(missing, []);
});

test("a translation fills in the same things", () => {
  const slots = (text: string) => [...new Set(text.match(/\{\d\}/g) ?? [])].sort();
  for (const [hungarian, english] of ENGLISH) assert.deepEqual(slots(english), slots(hungarian), hungarian);
});

test("a webhook speaks the language of whoever set it up", () => {
  const said = "Friday Crew leállt (a türelmi idő letelte után kilőve).";
  assert.equal(inLanguageOf({ locale: "de" }, said), "Friday Crew stopped (killed after the waiting time was over).");
  assert.equal(inLanguageOf({ locale: "hu" }, said), said);
  assert.equal(inLanguageOf({}, said), said);
  assert.equal(inLanguageOf({ locale: "en" }, "something else"), "something else");
});

test("what the backend says in English has its Hungarian", () => {
  const known = new Set(IN_HUNGARIAN.map(([english]) => english));
  for (const name of ["auth/auth.middleware.ts", "auth/auth.routes.ts", "auth/user-store.ts", "auth/users.routes.ts"]) {
    const source = fs.readFileSync(path.join(__dirname, "../src", name), "utf-8");
    for (const [, text] of source.matchAll(/(?:error: |new Error\()"([^"]+)"/g)) assert.ok(known.has(text), `${name}: ${text}`);
  }
});
