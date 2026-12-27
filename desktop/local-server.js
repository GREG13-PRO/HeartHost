const { app } = require("electron");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

/**
 * Runs Hearthost's own backend inside this app.
 *
 * The app began as a window onto a dashboard running somewhere else, which is
 * right when the servers live on another machine. This is the other case: the
 * servers are on *this* machine, and then asking someone to install Node, clone
 * a repository and run a service first is asking them to do the hard part
 * themselves.
 *
 * The backend is shipped compiled next to the app rather than bundled into the
 * asar: it spawns as a separate Node process, and a process cannot be started
 * from inside an archive.
 *
 * The two talk over a private channel that only a parent and its child have.
 * It carries the sign-in token and the request to stop, and when this app
 * disappears for any reason the channel closes, which the backend takes as the
 * signal to save and stop the servers.
 */

const FIRST_PORT = 3000;
/** Long enough for a large world to finish saving. */
const STOP_TIMEOUT_MS = 120_000;
const MAX_LOG_BYTES = 5 * 1024 * 1024;

let child = null;
let token = null;
let starting = null;

function backendDir() {
  // Packaged: resources/backend. Development: the sibling checkout.
  const packaged = path.join(process.resourcesPath ?? "", "backend");
  if (fs.existsSync(path.join(packaged, "dist", "index.js"))) return packaged;
  return path.join(__dirname, "..", "backend");
}

function configPath() {
  return path.join(app.getPath("userData"), "local-server.json");
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), "utf-8"));
  } catch {
    return null;
  }
}

function writeConfig(config) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  // 0600: this file holds the session secret and the admin password hash.
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2), { mode: 0o600 });
}

function clearConfig() {
  fs.rmSync(configPath(), { force: true });
}

/**
 * Hashes with the backend's own bcryptjs.
 *
 * Reusing it rather than adding a dependency here guarantees the hash is
 * verifiable by the code that will check it - a mismatched bcrypt version
 * would produce a password that is simply always wrong.
 */
function hashPassword(password) {
  const bcrypt = require(path.join(backendDir(), "node_modules", "bcryptjs"));
  return bcrypt.hashSync(password, 10);
}

/**
 * Not under Documents: OneDrive commonly synchronises that folder, and a world
 * being uploaded while the server writes it is how worlds get corrupted.
 */
function defaultDataDir() {
  return path.join(app.getPath("home"), "Hearthost");
}

function isConfigured() {
  const config = readConfig();
  return Boolean(config && config.dataDir && config.port);
}

function isFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port, "127.0.0.1");
  });
}

async function freePort(from) {
  for (let port = from; port < from + 200; port++) {
    if (await isFree(port)) return port;
  }
  throw new Error(`No free port from ${from}.`);
}

/**
 * Sets up a panel on this machine. Everything has a default, so the caller
 * needs to ask nothing.
 *
 * Nobody is told the password because nobody needs it: this app signs in by
 * itself. A random one still exists, so the login form is never open to a
 * guess, and it can be changed to a known one under Users.
 */
async function configure({ dataDir, port } = {}) {
  const folder = dataDir || defaultDataDir();
  fs.mkdirSync(folder, { recursive: true });
  writeConfig({
    dataDir: folder,
    port: await freePort(Number.isInteger(port) ? port : FIRST_PORT),
    // Generated once and kept: regenerating it on every start would log
    // everyone out whenever the app restarts.
    sessionSecret: crypto.randomBytes(32).toString("hex"),
    adminPasswordHash: hashPassword(crypto.randomBytes(24).toString("base64url")),
    passwordless: true,
  });
}

function openLog() {
  const file = path.join(app.getPath("userData"), "local-server.log");
  try {
    if (fs.statSync(file).size > MAX_LOG_BYTES) fs.renameSync(file, `${file}.old`);
  } catch {
    // No log yet.
  }
  return fs.createWriteStream(file, { flags: "a" });
}

async function launch() {
  const config = readConfig();
  if (!config) throw new Error("The local server is not set up.");

  const dir = backendDir();
  const entry = path.join(dir, "dist", "index.js");
  if (!fs.existsSync(entry)) throw new Error(`Missing from this package: ${entry}`);

  // Another program may have taken the port since last time.
  const port = await freePort(config.port);
  if (port !== config.port) {
    config.port = port;
    writeConfig(config);
  }

  const started = spawn(process.execPath, [entry], {
    cwd: dir,
    env: {
      ...process.env,
      // Tells Electron's bundled Node to behave as plain Node for this child,
      // which is what running a server rather than a window needs.
      ELECTRON_RUN_AS_NODE: "1",
      PORT: String(port),
      // Only this machine: the panel is for the person sitting at it, and
      // putting it on the network without being asked would be a surprise.
      HOST: "127.0.0.1",
      DATA_DIR: config.dataDir,
      SERVERS_ROOT: path.join(config.dataDir, "servers"),
      SESSION_SECRET: config.sessionSecret,
      ADMIN_PASSWORD_HASH: config.adminPasswordHash,
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    windowsHide: true,
  });
  child = started;

  const log = openLog();
  started.stdout.pipe(log, { end: false });
  started.stderr.pipe(log, { end: false });
  started.on("error", (err) => log.write(`\n[app] ${err.message}\n`));
  started.on("exit", (code) => {
    log.write(`\n[app] backend exited (${code})\n`);
    if (child === started) {
      child = null;
      token = null;
    }
  });

  await waitUntilReady(port);

  // A panel somebody chose a password for keeps asking for it.
  if (config.passwordless) {
    const secret = crypto.randomBytes(32).toString("hex");
    await ask({ type: "token", token: secret }, "ready");
    token = secret;
  }
  return config;
}

/** Starts the backend, or returns the one already running. */
function start() {
  if (child && !starting) return Promise.resolve(readConfig());
  starting ??= launch().finally(() => {
    starting = null;
  });
  return starting;
}

/** Sends one message and waits for the answer of the given type. */
function ask(message, answerType, timeoutMs = 10_000) {
  const target = child;
  if (!target?.connected) return Promise.reject(new Error("The backend is not running."));
  return new Promise((resolve, reject) => {
    const finish = (fn, value) => {
      clearTimeout(timer);
      target.off("message", onMessage);
      target.off("exit", onExit);
      fn(value);
    };
    const onMessage = (answer) => {
      if (answer?.type === answerType) finish(resolve, answer);
    };
    const onExit = () => finish(reject, new Error("The backend stopped."));
    const timer = setTimeout(() => finish(reject, new Error("The backend did not answer.")), timeoutMs);
    target.on("message", onMessage);
    target.once("exit", onExit);
    target.send(message);
  });
}

/** Names of the servers that would stop if the app closed now. */
async function runningServers() {
  if (!child) return [];
  try {
    return (await ask({ type: "running" }, "running", 5000)).names;
  } catch {
    return [];
  }
}

/** Asks the backend to save and stop everything, and waits until it has. */
function stop() {
  const target = child;
  if (!target) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => target.kill(), STOP_TIMEOUT_MS);
    target.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    if (target.connected) target.send({ type: "shutdown" });
    else target.kill();
  });
}

/** For when Windows is shutting down and there is no time to wait. */
function requestStop() {
  if (child?.connected) child.send({ type: "shutdown" });
}

function origin() {
  const config = readConfig();
  return config ? `http://127.0.0.1:${config.port}` : null;
}

/**
 * Signs this app's own window in, without a password.
 *
 * The request is made from here rather than from the page, so the token never
 * enters a page - not even our own, which also shows text written by plugins
 * and players.
 */
async function signIn(session) {
  if (!child || !token) return false;
  const res = await session.fetch(`${origin()}/api/auth/desktop`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", "x-hearthost-token": token },
    body: "{}",
  });
  return res.ok;
}

/** Waits for the backend to answer, so the window is not shown against nothing. */
async function waitUntilReady(port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!child) throw new Error("The backend stopped while starting.");
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/auth/status`, {
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok || res.status === 401) return;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("The backend did not start in time.");
}

module.exports = {
  isConfigured,
  isRunning: () => child !== null,
  configure,
  defaultDataDir,
  start,
  stop,
  requestStop,
  runningServers,
  signIn,
  canSignIn: () => token !== null,
  origin,
  readConfig,
  clearConfig,
};
