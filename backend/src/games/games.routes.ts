import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Router } from "express";
import { env } from "../config/env";
import { requireAdmin, requirePermission } from "../auth/auth.middleware";
import { lanAddress } from "../servers/connection-doctor";
import { diskSpace } from "../servers/host-info";
import { uniqueFolder } from "../servers/install-defaults";
import { trackInstall } from "../servers/install-progress";
import { isServerRunning, prepareGame } from "../servers/process-manager";
import { serverRegistry, toPublicEntry } from "../servers/registry";
import { gameState, HOSTED_GAMES, hostedGame } from "./index";
import { GameError, portsText, type HostedGame } from "./game";
import { gamesDrive } from "./game-files";
import { gameIcon } from "./icons";

/** The picture of any game in the catalogue, for whoever is signed in. */
export const gameIconsRouter = Router();

gameIconsRouter.get("/:slug", async (req, res) => {
  const icon = await gameIcon(req.params.slug);
  if (!icon) {
    res.status(404).json({ error: "No icon" });
    return;
  }
  res.set("Cache-Control", "private, max-age=604800").type(icon.type).send(icon.data);
});

/** Making one: which games this machine can host, and then doing it. */
export const gamesInstallRouter = Router();

function assertPreset(game: HostedGame, preset: unknown): asserts preset is string {
  if (!game.presets.includes(preset as string)) throw new GameError("Ismeretlen nehézség.");
}

gamesInstallRouter.get("/", requireAdmin, async (_req, res) => {
  await fsp.mkdir(env.dataDir, { recursive: true });
  const disk = await diskSpace(gamesDrive());
  const memoryMb = Math.round(os.totalmem() / 1024 ** 2);
  res.json({
    memoryMb,
    games: HOSTED_GAMES.filter((game) => game.supported()).map((game) => ({
      id: game.id,
      label: game.label,
      presets: game.presets,
      defaultPreset: game.defaultPreset,
      downloadMb: game.downloadMb,
      neededGb: Math.round(game.neededBytes / 1024 ** 3),
      tightMemory: memoryMb < game.roomyMemoryMb,
      memoryNeededMb: memoryMb < (game.minimumMemoryMb ?? 0) ? game.minimumMemoryMb : null,
      untested: game.untested ?? false,
      licence: game.licence ?? null,
      ownCopy: game.ownCopy ? { found: game.ownCopy.find() } : null,
      enoughDisk: game.installed() || disk === null || disk.freeBytes >= game.neededBytes,
    })),
  });
});

gamesInstallRouter.post("/:game", requireAdmin, async (req, res) => {
  const game = hostedGame(req.params.game);
  if (!game) {
    res.status(404).json({ error: "Unknown game" });
    return;
  }
  const { name, folder, preset = game.defaultPreset, progressId, gameDir, acceptLicence } = req.body ?? {};
  if (typeof name !== "string" || !name.trim()) {
    res.status(400).json({ error: "name is required" });
    return;
  }
  if (!game.supported()) {
    res.status(400).json({ error: `${game.label}-szerver egyelőre csak Windowson készíthető.` });
    return;
  }
  const progress = trackInstall(progressId);
  try {
    assertPreset(game, preset);
    if (game.licence && acceptLicence !== true) {
      throw new GameError(`A ${game.label} szerveréhez el kell fogadni a készítője licencét.`);
    }
    // Before anything is fetched or made: the folder of the game may be wrong.
    const config = await game.newConfig(
      name,
      preset,
      serverRegistry.list(),
      typeof gameDir === "string" ? gameDir.trim() : undefined
    );
    const target =
      typeof folder === "string" && folder.trim() ? path.resolve(folder.trim()) : uniqueFolder(name);
    if (fs.existsSync(target) && (await fsp.readdir(target)).length > 0) {
      throw new GameError(`Ez a mappa nem üres: ${target}`);
    }
    // First, so that a failed download leaves no empty server behind.
    await prepareGame(game, progress.report);
    await fsp.mkdir(path.join(target, "save"), { recursive: true });
    const entry = serverRegistry.createHosted(game.id, name, target, config);
    res.status(201).json({ server: toPublicEntry(entry) });
  } catch (err) {
    res.status(err instanceof GameError ? 400 : 500).json({ error: (err as Error).message });
  } finally {
    progress.done();
  }
});

/** One that exists: how to get in, and the few things it can be told. */
export const gameRouter = Router({ mergeParams: true });

const idOf = (req: { params: unknown }) => (req.params as { id: string }).id;

gameRouter.get("/", requirePermission("players"), async (req, res) => {
  const entry = serverRegistry.get(idOf(req));
  const game = entry && hostedGame(entry.game);
  if (!entry?.hosted || !game) {
    res.status(404).json({ error: "Server not found" });
    return;
  }
  const state = gameState(entry.id);
  // These two put somebody in charge, so not everybody who may invite gets them.
  const inCharge = Boolean(req.user?.isAdmin || req.user?.permissions[entry.id]?.settings);
  const panel = game.panel?.(entry);
  const routerPorts = game.routerPorts?.(entry.hosted);
  res.json({
    running: await isServerRunning(entry),
    ready: state?.ready ?? false,
    // One that was chosen here is good at any time; the other has to be waited for.
    joinCode: entry.hosted.gameId ?? state?.joinCode ?? null,
    password: entry.hosted.password ?? null,
    address:
      game.joinBy === "address"
        ? {
            port: entry.hosted.port ?? null,
            lan: lanAddress(),
            tunnel: game.tunnel !== undefined,
            routerPorts: routerPorts ? portsText(routerPorts) : null,
          }
        : null,
    ownerKey: inCharge ? (state?.ownerKey ?? null) : null,
    panel: panel && inCharge ? panel : null,
    preset: entry.hosted.preset,
    presets: game.presets,
    presetFixed: game.presetFixed,
  });
});

gameRouter.put("/", requirePermission("settings"), (req, res) => {
  const entry = serverRegistry.get(idOf(req));
  const game = entry && hostedGame(entry.game);
  if (!entry?.hosted || !game) {
    res.status(404).json({ error: "Server not found" });
    return;
  }
  try {
    const name = String(req.body?.name ?? entry.name).trim() || entry.name;
    const config = { ...entry.hosted };
    if (config.password !== undefined && req.body?.password !== undefined) config.password = req.body.password;
    if (!game.presetFixed && req.body?.preset !== undefined) config.preset = req.body.preset;
    assertPreset(game, config.preset);
    game.assertConfig(name, config);
    res.json({ server: toPublicEntry(serverRegistry.updateHosted(entry.id, name, config)) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});
