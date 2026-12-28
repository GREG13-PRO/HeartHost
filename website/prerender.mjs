// Puts the finished page into index.html, so it can be read without waiting for the scripts.
import fs from "node:fs";

const { render } = await import("./dist-server/server.js");
const file = new URL("dist/index.html", import.meta.url);
fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("<!--page-->", () => render()));
fs.rmSync(new URL("dist-server", import.meta.url), { recursive: true });
