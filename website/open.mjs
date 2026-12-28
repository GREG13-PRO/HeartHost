// Writes index.html next to this file: the whole site in one file that opens with a
// double click, without a server. Run by `npm run build` and `npm run look`.
import fs from "node:fs";

const from = new URL("dist-open/", import.meta.url);
let page = fs.readFileSync(new URL("index.html", from), "utf8");
const read = (address) => fs.readFileSync(new URL(address.replace("/HeartHost/", ""), from), "utf8");
let script = "";
page = page
  .replace(/<script[^>]*src="([^"]+)"[^>]*><\/script>/g, (_, src) => ((script = read(src)), ""))
  .replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_, href) => `<style>${read(href)}</style>`)
  .replace(/\s*<link rel="(?:preload|canonical|icon)"[^>]*>/g, "")
  .replace("<!--page-->", "")
  .replace("</body>", () => `<script>${script.replace(/<\/script/g, "<\\/script")}</script></body>`);
fs.writeFileSync(new URL("index.html", import.meta.url), page);
fs.rmSync(from, { recursive: true, maxRetries: 20, retryDelay: 250 });
