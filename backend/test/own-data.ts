import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** A data folder nobody else uses. Where it is gets read once, at the first import. */
export const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hearthost-games-"));
process.env.DATA_DIR = dataDir;