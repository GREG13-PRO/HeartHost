# Your first Minecraft server, start to finish

> **Want a server for another game?** On Windows, pick one at the top of the
> wizard, or open **See all games**. Hearthost asks for little more than a name,
> then shows what to send your friends so they can join. Most of these servers
> have been tried; the [list of games](../README.md#games) says which ones, and
> Hearthost tells you when a game is still new and untried. The rest of this guide is about Minecraft.

> **Friends on phones or tablets?** The wizard asks where you will play from. Pick
> **both** and people on computers and phones share one world. This is new: the
> servers have been tried, joining from a real phone has not.

This guide assumes you have never run a Minecraft server before. It does not
assume you know what a JAR file is, what `server.properties` does, or what a
port number is for. Where those come up, they are explained once and then used.

Everything on Windows is done by clicking. On Linux there are a few commands to
copy at the very start.

**Contents**

1. [What this actually is](#1-what-this-actually-is)
2. [Installing Hearthost](#2-installing-hearthost)
3. [Making your first server](#3-making-your-first-server)
4. [Starting it and joining](#4-starting-it-and-joining)
5. [The five screens](#5-the-five-screens)
6. [Changing a setting without hunting for it](#6-changing-a-setting-without-hunting-for-it)
7. [The things everyone wants to change first](#7-the-things-everyone-wants-to-change-first)
8. [Letting friends in from the internet](#8-letting-friends-in-from-the-internet)
9. [When something goes wrong](#9-when-something-goes-wrong)
10. [When you outgrow the simple view](#10-when-you-outgrow-the-simple-view)

---

## 1. What this actually is

A Minecraft server is a program that runs on a computer and keeps a world
running, so that several people can be in the same world at the same time. It
has no window and no buttons — normally you run it in a terminal and control it
by typing commands.

Hearthost runs that program for you. You press Start, and the server starts. You
change a setting with a switch instead of editing a text file. The world shows up
as a map you can look at.

**What you need:**

- A computer. Either the Windows PC you play on, or a Linux machine that stays on
  (a cheap VPS, an old laptop, a Raspberry Pi 4 or better).
- About 2 GB of RAM free for a small survival server. 4 GB if you want plugins
  and a few friends.

**Which one?** Start with Windows if you play together in the evening: it is the
quickest, and your friends can join for as long as your PC and Hearthost are on.
Choose Linux if the server should be there day and night.

**What you do not need:** a paid host, a domain name, port forwarding, or any
knowledge of the command line.

---

## 2. Installing Hearthost

### On Windows

1. Open the [latest release](https://github.com/GREG13-PRO/HeartHost/releases/latest)
   and download the file that starts with `Hearthost.Setup`.
2. Run it. The installer is not signed, so Windows may warn you: choose
   **More info**, then **Run anyway**. Press **Install** and wait for the bar to fill.
3. Open Hearthost and choose **Make a server on this computer**.

That is all. Java is downloaded for you, and there is no password to invent.
Continue with [section 3](#3-making-your-first-server).

### On Linux

On the Linux machine:

```bash
sudo apt update
sudo apt install -y git screen nodejs npm openjdk-21-jre-headless
git clone https://github.com/GREG13-PRO/HeartHost.git
cd Hearthost
npm install
npm run build
```

That installs the things Hearthost needs, downloads it and builds it.

> Java 21 runs Minecraft 1.20.5 to 1.21.x. For version 26 and newer, install
> `openjdk-25-jre-headless` instead.

Next, choose the admin password. Replace `your-password` at the end of this
line, keeping the quotes, and run it in the same folder:

```bash
node -e 'require("fs").writeFileSync("backend/.env", `SESSION_SECRET=${require("crypto").randomBytes(32).toString("hex")}\nADMIN_PASSWORD_HASH=${require("bcryptjs").hashSync(process.argv[1], 10)}\n`, { mode: 0o600 })' 'your-password'
```

It writes the dashboard's settings file, with a scrambled form of the password
rather than the password itself. Pick a real one: this account can start, stop
and delete servers.

Then start it:

```bash
npm start
```

Now open a browser and go to `http://<the machine's address>:3000`. On the
machine itself that is `http://localhost:3000`. On another computer on the same
network, use the machine's local address — something like `192.168.1.40`.

Sign in with the username `admin` and the password you just chose. You can add
accounts for other people later, under **Manage**.

> **Keep it running after you close the terminal.** The commands above stop
> when you shut the terminal window. To keep the dashboard running for good,
> the [technical guide](advanced.md#running-it-as-a-service) shows how to install it as a service.

---

## 3. Making your first server

The first time, this screen opens by itself. Later it is behind the **+** next to
**Servers** in the left sidebar.

| Field | What to put |
|---|---|
| **What should it be called?** | Anything. It is only a label. |
| **Minecraft version** | The version you and your friends play. Everyone needs the same one. |
| **Your name in Minecraft** | So that you can join and run commands in the game. You can add it later. |

The rest is chosen for you: the kind of server, the folder, a free port and the
memory. To decide those yourself, open **Advanced**.

**Which type?**

- **Paper** — vanilla Minecraft, but much faster, and it accepts plugins.
  This is the right answer for almost everybody. Nothing about the game
  changes; the server just handles more players on the same hardware.
- **Vanilla** — exactly what Mojang ships. Slower, no plugins. Choose this only
  if you specifically want nothing added.
- **Purpur** — Paper with extra settings to fiddle with. Fine, but Paper first.
- **Fabric / Quilt / Forge / NeoForge** — for playing with *mods*, which every
  player must also install. Do not start here.
- **BungeeCord / Velocity** — these join several servers into one network. They
  are not a server you can play on. Not for a first server.

**Before you can add it there is one tick box: the EULA.** A Minecraft server refuses
to run until you have accepted
[Mojang's End User Licence Agreement](https://aka.ms/MinecraftEULA) — that is
their rule, not this dashboard's. Ticking it is what writes `eula=true` into
the server folder. Nothing is created until you do, and it is worth reading
once. (Servers that only route players between other servers — BungeeCord and
Velocity — are not Minecraft servers and are not asked.)

Press **Create server**. Hearthost downloads what it needs, starts the server and
builds the world. The first time takes a few minutes.

> If Windows asks about network access, choose **Allow**. Otherwise your friends
> cannot join.

---

## 4. Starting it and joining

A new server is already running when the screen says **Done**. After that you turn
it on and off with the **Start** and **Stop** buttons on its page.

Now open Minecraft, go to **Multiplayer → Add Server**, and enter the address:

- On the same machine: `localhost`
- On the same home network: the address Hearthost shows, e.g. `192.168.1.40`

If the port is not 25565, it comes after a colon: `192.168.1.40:25566`. The
addresses Hearthost shows already include it.

You should be in your own world.

**Sleep when empty.** On a computer with up to 16 GB of memory, a new server goes
to sleep when nobody has been in for 10 minutes: it saves, closes, and gives its
memory back. When someone on your list tries to join, it starts by itself, and
they can get in a minute or two later. Only looking at the server list does not
wake it. You can turn this off on the server's page. Hearthost has to stay open
for it to work, and if Windows asks whether it may use the network, allow it.

---

## 5. The five screens

A new installation starts in the **simple view**. It shows five sections and
hides the rest. Everything else still exists: the **Switch to full view** button at the
bottom of the server's menu in the left sidebar shows it, and the same button
brings you back.

**Overview** — is it running, who is playing, a button to invite your friends and
one to make a copy of the world. The screen to look at when someone says "is the
server down?"

**Console** — the server's own output, live, and a box to type commands into.
The two worth knowing:

- `op YourName` — makes you an operator, so you can use `/gamemode`, `/tp` and
  the rest in game.
- `stop` — shuts the server down properly. (The Stop button does the same
  thing.)

**Players** — who is online, and the buttons to kick, ban or op them without
typing anything. The chat is here too, and so is **Can they join?**, which works
out why somebody cannot get in.

**World** — a map of your world, generated from the actual world files. Drag to
move, scroll to zoom, press **3D** to tilt it. Useful straight away for finding
where somebody built something.

**Settings** — the server's settings, as switches and dropdowns rather than a
text file. In the simple view this shows only the ones a new server is actually set
up with. The rest are still searchable — see the next section.

---

## 6. Changing a setting without hunting for it

This is the part worth putting in your video, because it is what makes the
difference between a five-minute setup and an afternoon.

**Press `Ctrl+K`** (or `⌘K` on a Mac), or click the search box in the top right,
or just press `/`.

Type what you want. Not where it lives — *what it is*.

| Type this | You get |
|---|---|
| `pvp` | The PvP switch, opened, with everything else out of the way |
| `difficulty` | The difficulty dropdown |
| `keepinv` | The `keepInventory` game rule |
| `whitelist` | The whitelist switch |
| `seed` | Your world's seed |
| `creeper` | `mobGriefing` — the rule that stops creepers wrecking builds |
| `map` | The map screen |

Press **Enter** and you land on the actual control, with the row highlighted.
Not the tab it lives on — the control.

This works for the server properties, the common game rules, every
tab, and every server you have. It searches descriptions too, so you can find
something by what it does when you cannot remember what it is called.

---

## 7. The things everyone wants to change first

Each of these is `Ctrl+K`, type, Enter.

**"I want it to be just my friends."**
A server made with Hearthost starts that way. Press **Open** under **Invite your
friends** and add each of them by name. Anyone not on the list is refused.

**"I keep losing my stuff when I die."**
Search `keepinv`, turn `keepInventory` on.

**"Creepers keep blowing up my house."**
Search `creeper`, turn `mobGriefing` off. This also stops endermen moving blocks
and zombies breaking doors.

**"It is too hard / too easy."**
Search `difficulty`. `peaceful` removes hostile mobs entirely.

**"I want the server name in the server list to say something."**
Search `motd`. This is the line under the server name in Minecraft's server
list.

**"The server is laggy."**
Search `view-distance` and lower it — 10 is the default, 6 or 7 makes a large
difference and is barely noticeable in play. That one setting does more than
anything else on modest hardware.

> **Some settings only apply after a restart.** Those are marked. Change it,
> then press Restart.

---

## 8. Letting friends in from the internet

Everything so far works on your own network. For someone elsewhere to join,
their connection has to reach your machine, and by default your router will not
let it.

**The easy way — the built-in Playit.gg tunnel.** A small program on your
machine that gives you a public address. No router settings, and it works behind
connections where port forwarding is impossible. This is what to recommend to a
beginner.

1. On the server's page press **Open** under **Invite your friends**.
2. Under **From anywhere else**, turn on the switch that says you want the server
   reachable from the internet, and press **Get a public address**.
3. Press **Open playit.gg**, sign in or create a free account there, and approve
   this computer.
4. Your public address appears in Hearthost. Send it to your friends: that is what
   they type into Minecraft.

Hearthost turns the tunnel off by itself when you stop the server, so nothing is
left open, and back on when you start it. The address stays the same. A server that
is only asleep keeps it, because that is how your friends wake it up.

**Managing the servers together.** In the app, **Manage → Users** has a switch
called **Let others help**. With it on, somebody on the same home network can open
your panel from their own Hearthost, with a name and password you give them, and
only see the servers you allowed. It is off by default and does not work over the
internet.

**The direct way — port forwarding.** In your router's settings, forward TCP
port 25565 to your machine's local address. Your friends then connect to your
home's public IP.

Two things to say out loud if you are making a video about this:

- Either way, strangers can now reach your server. Before you do it, open
  the **Security** tab (it is in the full view) and deal with anything
  it flags. It checks for exactly the things that get servers attacked.
- With port forwarding, your home IP may change from time to time. A free dynamic-DNS name saves
  re-telling everyone the number.

---

## 9. When something goes wrong

**The server stops right after starting.** The Overview says why when it can: the
port is taken, there is too little memory, the wrong Java. If it cannot, open Console and read upward from
the bottom. The real error is usually four or five lines above the last line.

**"Failed to bind to port".** Something else is already using that port —
usually another copy of the same server that did not shut down. Press Kill,
then Start.

**"Outdated server!" or "Outdated client!" when joining.** Your Minecraft
version and the server's do not match. The version is on the Overview screen;
change Minecraft's to match, or make a new server on the right version.

**Java errors on startup.** Newer Minecraft needs newer Java. 1.20.5 and above
want Java 21, and version 26 wants Java 25. On Windows Hearthost downloads the
right one with each new server. On Linux you install it yourself, for example with
`sudo apt install openjdk-21-jre-headless`.

**It runs, but it is unbearably slow.** Check memory on Overview. If it is
pinned at its limit, either give it more or lower `view-distance`. A server
short of memory pauses constantly.

**You locked yourself out with the whitelist.** Console:
`whitelist off`.

---

## 10. When you outgrow the simple view

Press the **Switch to full view** button at the bottom of the server's menu and everything appears. Briefly, what
you have been missing:

- **Plugins** — a browser that installs plugins from Modrinth and Hangar
  directly. Start with EssentialsX (homes, warps, `/tpa`), LuckPerms (ranks and
  permissions), and CoreProtect (undo any griefing).
- **Schematics** — upload a build, place it on the 3D map, and see exactly where
  it will land before it is written into the world.
- **Schedules** — automatic restarts and backups. Set a nightly backup on day
  one; the first time you need it you will not have to be told twice.
- **Security** — a scan of the things that get servers broken into, with a
  button to fix each one and a button to say "I know, it is deliberate".
- **Timeline / Performance / Statistics** — what changed and when, where the lag
  comes from, who plays and for how long.
- **Backups** — a full copy of the server folder, one button, restorable.

The search box reaches all of it from wherever you are.

---

## A note on updates

The Windows and Mac app looks for a new version when it starts and tells you.
Nothing installs itself — it asks first.

On Windows, press **Update now**. Hearthost downloads the new version, checks that
it arrived unharmed, saves your worlds, closes, updates and opens again. If
servers are running, it asks before it stops them. On a Mac the button opens the
download page.

On a Linux server, **Manage → Apps** can also fetch each release from GitHub and
offer it to every copy of the app on your network.
