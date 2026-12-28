// Empties the build folders first. A program that syncs or scans the folder can hold a
// file for a moment, so it tries again instead of stopping the build.
import fs from "node:fs";

for (const name of process.argv[2] === "open" ? ["dist-open"] : ["dist", "dist-server", "dist-open"])
  fs.rmSync(new URL(`${name}/`, import.meta.url), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
