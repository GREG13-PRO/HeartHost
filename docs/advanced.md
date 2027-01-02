# Hearthost: the technical guide

For running Hearthost on Linux, keeping it on day and night, and changing the code. If
you only want to play on a Windows PC, the [main page](../README.md) is enough.

**Contents**

- [Windows or Linux](#windows-or-linux)
- [Everything it can do](#everything-it-can-do)
- [Installing on Linux](#installing-on-linux)
- [Settings file](#settings-file)
- [Running it as a service](#running-it-as-a-service)
- [Adding a server](#adding-a-server)
- [Friends from outside](#friends-from-outside)
- [Security](#security)
- [Known limits](#known-limits)
- [Working on the code](#working-on-the-code)

## Windows or Linux

- **Windows, on your own PC**: the app. The servers run for as long as Hearthost runs.
  Closing the window leaves it in the tray; quitting saves the worlds and stops the
  servers first.
- **Linux, day and night**: a separate machine or a VPS, used from a browser. The
  servers run in `screen` sessions, so they survive a restart of the dashboard. Linux
  runs Minecraft Java servers; the other games and Bedrock are Windows only for now.

## Everything it can do

- **Servers**: start, stop, restart after a crash, live console, scheduled tasks and
  macros. Installs Paper, Purpur, Vanilla, Fabric, Quilt, Forge, NeoForge, BungeeCord
  and Velocity.
- **Phones and computers together**: a Java server with Geyser, Floodgate and
  ViaVersion, which Hearthost downloads and updates. Phones only: Mojang's own Bedrock
  server, on Windows.
- **Sleep when empty**: for Minecraft, Terraria, Palworld and Rust. Waking up has not
  been tried with the real Palworld and Rust games yet.
- **Players**: chat, profiles, whitelist and bans, a LuckPerms editor, and a page that
  works out why somebody cannot join.
- **World**: 2D and 3D map from the world files, schematics, backups, and a time machine
  that takes the world back to an earlier state.
- **Content**: plugin browser (Modrinth and Hangar), resource packs, datapacks, files.
- **Settings**: `server.properties`, game rules and MOTD as forms.
- **Control**: several users with rights per server, activity log, security check,
  webhooks, performance and statistics.

Servers for other games come from the game's official source and are updated at every
start.

## Installing on Linux

You need:

- **Node.js 18 or newer**
- **Java** that fits the Minecraft version: 1.20.5 to 1.21.x need Java 21, version 26
  needs Java 25
- **screen**

```bash
sudo apt update
sudo apt install -y git screen nodejs npm openjdk-21-jre-headless
node --version   # should be 18 or more
```

No dependency has to be compiled, so `build-essential` and `python3` are not needed.

```bash
git clone https://github.com/GREG13-PRO/HeartHost.git
cd Hearthost
npm install
```

Now make `backend/.env`. This command creates a random `SESSION_SECRET` and stores only
the hash of your password. It overwrites an existing `backend/.env`:

```bash
node -e 'require("fs").writeFileSync("backend/.env", `SESSION_SECRET=${require("crypto").randomBytes(32).toString("hex")}\nADMIN_PASSWORD_HASH=${require("bcryptjs").hashSync(process.argv[1], 10)}\n`, { mode: 0o600 })' 'your-password'
```

Then build and start it:

```bash
npm run build
npm start
```

Open `http://<address of the machine>:3000` and sign in as **`admin`** with that password.
You can add more users inside.

> **Important:** always run the dashboard as the Linux user that owns the Minecraft
> folders and the `screen` sessions. `screen -ls` only shows a user's own sessions.

## Settings file

These go into `backend/.env`:

| Setting | What it is for | Default |
|---|---|---|
| `SESSION_SECRET` | signs the sessions; always set it | none |
| `ADMIN_PASSWORD_HASH` | bcrypt hash of the first `admin` user's password | none |
| `PORT` | port of the dashboard | `3000` |
| `HOST` | address to listen on; with `127.0.0.1` only this machine can reach it | all |
| `DATA_DIR` | folder for the dashboard's data | `backend/data` |

`ADMIN_PASSWORD_HASH` only counts at the first start, when the file of users
(`auth.json`) is made. After that, change the password inside the dashboard.

## Running it as a service

Recommended: it then starts with the machine, and again after a crash. Have
`backend/.env` and `npm run build` ready first.

```bash
sudo cp deploy/mc-dashboard.service /etc/systemd/system/
# edit User= and WorkingDirectory= in it to match your user and folder
sudo systemctl daemon-reload
sudo systemctl enable --now mc-dashboard
```

**If you write your own unit file**, two things matter:

- Set `KillMode=process`. Otherwise systemd also kills the Minecraft servers in their
  `screen` sessions whenever the dashboard restarts.
- Let `ExecStart` call `node dist/index.js` directly, not `npm start`. npm puts extra
  processes around the real one, so systemd would follow the wrong process, and a
  restart would end in a port conflict.

The included file does both.

## Adding a server

Use the **+** next to **Servers** in the sidebar.

**A new server**: the wizard asks for a name, a version and your name in the game. It
picks the folder, a free port, the memory and RCON; you can change these under
**Advanced**. Minecraft servers need you to accept Mojang's EULA.

**A server you already have**: under **Advanced**, press **I already have a server
folder**, then give:

- **Name**: anything.
- **Folder**: the full path, such as `/home/mc/survival`.
- **Start script**: a file in that folder. On Linux a `.sh`, which does not have to be
  executable. Without `screen`, `.bat`, `.cmd` and `.jar` work too.
- **Stop command**: what is typed into the console to stop it. `stop` for Paper, Spigot
  and Vanilla, `end` for BungeeCord.
- **RCON** (optional, for the player list): port and password. The dashboard writes them
  into `server.properties`, and they count from the next start. Leave it off for proxies.

## Friends from outside

- **playit.gg**: built in, on Windows and Linux. A free public address without touching
  the router. Its program only runs while a server that uses it is running or asleep.
  Some people report that friends could not join Rust servers this way.
- **Router (UPnP)**: Hearthost can ask the router to let friends in. Farming Simulator
  needs this. It works if UPnP is on in the router and your provider gives you your own
  public IP address.
- **Valheim** and **Core Keeper** need neither.

## Security

- Passwords are stored as bcrypt hashes, and sign-in attempts are limited.
- If the dashboard can be reached from outside your home network, put a reverse proxy
  with HTTPS (nginx, Caddy) in front of it. Over plain HTTP the password can be read on
  the way. The proxy has to pass on the original `Host` header (nginx:
  `proxy_set_header Host $host;`), otherwise the live console is refused with a 403.
- The file manager cannot leave the server's own folder.
- RCON passwords are in `backend/data/servers.json`. Git already ignores it; also set its
  permissions to `600`.

## Known limits

- If your `start.sh` restarts the server in a loop, the server may come back after
  **Stop**. After a minute the dashboard closes the whole `screen` session, which stops
  the loop too.
- On Linux, restarting the dashboard does not touch running servers. The live console
  reconnects within a few seconds.

## Working on the code

```bash
npm install
npm run dev:backend    # http://localhost:3000, API and WebSocket
npm run dev:frontend   # http://localhost:5173, open this one
```

```bash
npm run build          # compiles the backend and builds the frontend
npm start              # one Node process serves both
```

| Folder | What is in it |
|---|---|
| `backend/` | Node, Express and TypeScript; each game is a module in `src/games/` |
| `frontend/` | Vite and TypeScript, no framework; texts in `src/locales/` |
| `desktop/` | the Windows and Mac app, [described here](../desktop/README.md) |
| `android/` | the Android app |
| `plugin/` | the optional Minecraft plugin |

The old name `mc-dashboard` is still used in a few places inside, so that existing
installations keep working.
