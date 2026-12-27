import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Router } from "express";
import { requireAdmin, requirePermission } from "../auth/auth.middleware";
import { diskSpace } from "../servers/host-info";
import { uniqueFolder } from "../servers/install-defaults";
import { trackInstall } from "../servers/install-progress";
import { isServerRunning } from "../servers/process-manager";
import { serverRegistry, toPublicEntry } from "../servers/registry";
import { env } from "../config/env";
import {
  assertPassword,
  assertPreset,
  freeValheimPort,
  gamesDrive,
  NEEDED_BYTES,
  newPassword,
  PRESETS,
  updateValheim,
  ValheimError,
  valheimInstalled,
  valheimSupported,
} from "./valheim";
import { valheimState } from "./valheim-state";

/** Making one: whether this machine can, and then doing it. */
export const valheimInstallRouter = Router();

valheimInstallRouter.get("/", requireAdmin, async (req, res) => {
  const name = String(req.query.name ?? "").trim() || "valheim";
  const installed = valheimInstalled();
  await fsp.mkdir(env.dataDir, { recursive: true });
  const disk = await diskSpace(gamesDrive());
  res.json({
    supported: valheimSupported(),
    folder: uniqueFolder(name),
    presets: PRESETS,
    memoryMb: Math.round(os.totalmem() / 1024 ** 2),
    enoughDisk: installed || disk === null || disk.freeBytes >= NEEDED_BYTES,
  });
});

valheimInstallRouter.post("/", requireAdmin, async (req, res) => {
  const { name, folder, preset = "normal", progressId } = req.body ?? {};
  if (typeof name !== "string" || !name.trim()) {
    res.status(400).json({ error: "name is required" });
    return;
  }
  if (!valheimSupported()) {
    res.status(400).json({ error: "Valheim-szerver egyelőre csak Windowson készíthető." });
    return;
  }
  const progress = trackInstall(progressId);
  try {
    assertPreset(preset);
    const target =
      typeof folder === "string" && folder.trim() ? path.resolve(folder.trim()) : uniqueFolder(name);
    if (fs.existsSync(target) && (await fsp.readdir(target)).length > 0) {
      throw new ValheimError(`Ez a mappa nem üres: ${target}`);
    }
    // First, so that a failed download leaves no empty server behind.
    await updateValheim(progress.report);
    await fsp.mkdir(path.join(target, "save"), { recursive: true });
    let password = newPassword();
    while (name.toLowerCase().includes(password)) password = newPassword();
    const entry = serverRegistry.createValheim(name, target, {
      port: await freeValheimPort(serverRegistry.list()),
      password,
      preset,
    });
    res.status(201).json({ server: toPublicEntry(entry) });
  } catch (err) {
    res.status(err instanceof ValheimError ? 400 : 500).json({ error: (err as Error).message });
  } finally {
    progress.done();
  }
});

/** One that exists: how to get in, and the few things it can be told. */
export const valheimRouter = Router({ mergeParams: true });

const idOf = (req: { params: unknown }) => (req.params as { id: string }).id;

valheimRouter.get("/", requirePermission("players"), async (req, res) => {
  const entry = serverRegistry.get(idOf(req));
  if (!entry?.valheim) {
    res.status(404).json({ error: "Server not found" });
    return;
  }
  const state = valheimState(entry.id);
  res.json({
    joinCode: state?.joinCode ?? null,
    ready: state?.ready ?? false,
    running: await isServerRunning(entry),
    password: entry.valheim.password,
    preset: entry.valheim.preset,
    presets: PRESETS,
  });
});

valheimRouter.put("/", requirePermission("settings"), (req, res) => {
  const entry = serverRegistry.get(idOf(req));
  if (!entry?.valheim) {
    res.status(404).json({ error: "Server not found" });
    return;
  }
  try {
    const name = String(req.body?.name ?? entry.name).trim() || entry.name;
    const password = req.body?.password ?? entry.valheim.password;
    const preset = req.body?.preset ?? entry.valheim.preset;
    assertPassword(password, name);
    assertPreset(preset);
    const updated = serverRegistry.updateValheim(entry.id, name, { ...entry.valheim, password, preset });
    res.json({ server: toPublicEntry(updated) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
