# Minecraft Dashboard

Webes felügyeleti panel Minecraft-szerverekhez: egy vagy több szerver, akár
BungeeCord/Velocity proxy mögött, böngészőből kezelve.

> **New to running a Minecraft server?** Read
> [**Your first Minecraft server, start to finish**](docs/getting-started.md) —
> an English guide that assumes no prior knowledge and gets you from nothing to
> a world your friends can join.

## Mit tud

- **Szerverek**: indítás, leállítás, újraindítás összeomlás után, élő konzol,
  ütemezett feladatok, makrók. Telepítő Paper, Purpur, Vanilla, Fabric, Quilt,
  Forge, NeoForge, BungeeCord és Velocity szerverhez.
- **Játékosok**: chat, profilok, whitelist és tiltások, LuckPerms-szerkesztő,
  és egy oldal, ami megmondja, miért nem tud valaki belépni.
- **Világ**: 2D és 3D térkép a világ fájljaiból, schematicok, mentések, és
  időgép, amivel a világ egy korábbi állapotára lehet visszaállni.
- **Tartalom**: bővítménykereső (Modrinth és Hangar), resource packek,
  datapackek, fájlkezelő.
- **Beállítások**: `server.properties`, játékszabályok és MOTD űrlapon.
- **Biztonság és felügyelet**: több felhasználó szerverenkénti jogokkal,
  műveleti napló, biztonsági ellenőrzés, webhookok, teljesítmény és
  statisztika.
- **Nyilvános cím**: beépített playit.gg alagút, porttovábbítás nélkül (csak
  Linuxon).

A felület kilenc nyelven érhető el. A böngésző mellett van
[asztali alkalmazás](desktop/README.md) és Android-app is; a telepítők a
[kiadások](https://github.com/GREG13-PRO/mc-dashboard/releases) között vannak.

## Hol fut

**Linux az ajánlott környezet.** Itt a szerverek `screen` session-ökben futnak,
ezért túlélik a dashboard leállását és újraindítását.

Ahol nincs `screen` (például Windowson), a dashboard a saját
gyermekfolyamataként indítja a szervereket. Ez saját gépen, kipróbáláshoz jó, de
tudni kell róla:

- A szerverek a dashboardhoz kötődnek, ezért előbb őket állítsd le, és csak
  utána a dashboardot.
- Néhány funkció linuxos eszközökre épül (`ps`, `/proc`), így például a
  processzor- és memóriaadatok hiányozhatnak, a playit.gg alagút pedig nem
  érhető el.

## Előfeltételek

- **Node.js 18 vagy újabb**
- **Java**, a Minecraft-verziónak megfelelő: az 1.20.5–1.21.x verziókhoz Java 21
  kell, újabbakhoz újabb is kellhet
- **screen** (Linuxon)

```bash
sudo apt update
sudo apt install -y git screen nodejs npm openjdk-21-jre-headless
node --version   # legyen >= 18
```

A projektnek nincs natív (fordítást igénylő) függősége, így `build-essential`
és `python3` nem szükséges.

**Fontos:** a dashboardot mindig ugyanazzal a Linux-felhasználóval indítsd, mint
amelyik a Minecraft-mappákat birtokolja és a `screen` session-öket létrehozza —
a `screen -ls` csak az adott felhasználó saját session-jeit látja.

## Telepítés

```bash
git clone https://github.com/GREG13-PRO/mc-dashboard.git
cd mc-dashboard
npm install
```

Ezután hozd létre a `backend/.env` fájlt. Ez a parancs véletlen
`SESSION_SECRET`-et generál, és a jelszavadnak csak a hash-ét írja bele (a
meglévő `backend/.env`-et felülírja):

```bash
node -e 'require("fs").writeFileSync("backend/.env", `SESSION_SECRET=${require("crypto").randomBytes(32).toString("hex")}\nADMIN_PASSWORD_HASH=${require("bcryptjs").hashSync(process.argv[1], 10)}\n`, { mode: 0o600 })' 'ide-a-jelszavad'
```

Az első belépéshez a felhasználónév **`admin`**, a jelszó az itt megadott.
További felhasználókat már a felületen lehet felvenni.

| Beállítás | Mire való | Alapérték |
|---|---|---|
| `SESSION_SECRET` | a munkamenetek aláírása; mindig állítsd be | — |
| `ADMIN_PASSWORD_HASH` | az első `admin` felhasználó jelszavának bcrypt hash-e | — |
| `PORT` | a dashboard portja | `3000` |
| `HOST` | melyik címen figyeljen; `127.0.0.1` esetén csak erről a gépről érhető el | minden cím |
| `DATA_DIR` | a dashboard adatainak mappája | `backend/data` |

Az `ADMIN_PASSWORD_HASH` csak az első indításkor számít, amikor a felhasználók
fájlja (`auth.json`) létrejön. Utána a jelszót a felületen kell módosítani.

## Fejlesztői indítás

Két terminálban:

```bash
npm run dev:backend    # http://localhost:3000 API + WS
npm run dev:frontend   # http://localhost:5173 (proxyzza az API/WS-t a backendre)
```

Fejlesztéskor a böngészőben az 5173-as portot nyisd meg.

## Éles build és indítás

```bash
npm run build   # backend tsc + frontend vite build
npm start       # egyetlen Node process, ami az API-t és a beépített frontendet is szolgálja
```

Alapértelmezett port: 3000 (`backend/.env`-ben állítható).

## Futtatás systemd service-ként (ajánlott)

Előtte legyen kész a `backend/.env` és az `npm run build`. A
`deploy/mc-dashboard.service` sablon telepíti a dashboardot systemd service-ként,
hogy szerver-újraindításkor automatikusan elinduljon és összeomlás esetén
újrainduljon:

```bash
sudo cp deploy/mc-dashboard.service /etc/systemd/system/
# szerkeszd benne a User= és WorkingDirectory= sorokat, ha nem /home/minecraft/mc-dashboard-ban van
sudo systemctl daemon-reload
sudo systemctl enable --now mc-dashboard
```

**Kritikus, ha saját unit fájlt írsz:** mindenképp állítsd be a `KillMode=process`
sort, és az `ExecStart`-ban közvetlenül a `node dist/index.js`-t hívd (ne
`npm start`-ot). Anélkül systemd alapból az egész cgroupot (a dashboard ÉS a
`screen`-nel indított Minecraft szerverek Java processzei is ide tartoznak)
leállítja/kilövi minden `restart`/`stop` esetén — ez pont azt az előnyt veszi el,
amiért `screen`-t használunk (hogy a szerverek túléljék a dashboard
újraindítását). Az `npm start` viszont annyi shell/npm réteget rak a valódi
node process köré, hogy `KillMode=process` mellett systemd sosem a tényleges,
portot tartó processzt követi — emiatt egy restart nem állítja le a régit,
és a következő induláskor port-ütközéssel crash-loopol. A sablon mindkettőt
helyesen kezeli.

## Szerver hozzáadása

Az oldalsávban a **Szerverek** melletti **+** gombbal.

**Új szerver**: az Egyszerű mód csak a típust, a verziót és a nevet kéri, a
mappát, a szabad portot, a memóriát és az RCON-t kitalálja. A Haladó módban
minden mező szerkeszthető. Minecraft-szervernél el kell fogadnod a Mojang
EULA-ját.

**Meglévő szerver**: a Haladó módban a telepítési módnál válaszd a meglévő
mappát, és add meg:

- **Név**: bármi (pl. "Survival")
- **Mappa**: a szerver abszolút útvonala (pl. `/home/mc/survival`)
- **Start script**: a mappán belüli fájl neve. Linuxon `.sh`, nem kell
  futtathatónak lennie, a dashboard `bash`-sel hívja meg. `screen` nélkül `.bat`,
  `.cmd` és `.jar` is lehet.
- **Stop parancs**: amit a konzolba küld leállításkor (Spigot/Paper/vanilla:
  `stop`; BungeeCordnál `end` — ellenőrizd a saját verziódnál)
- **RCON** (opcionális, a játékoslistához): port és jelszó. A dashboard ezeket
  beírja a szerver `server.properties` fájljába, és a következő indításkor lépnek
  életbe. BungeeCord proxyhoz jellemzően nincs natív RCON, ott hagyd kikapcsolva.

## Biztonság

- A jelszavak bcrypt hash-ként vannak tárolva, a bejelentkezés rate-limitelt.
- Ha a dashboard a helyi hálózaton kívülről is elérhető, tegyél elé egy
  reverse proxy-t (nginx/Caddy) HTTPS-sel — a jelszó plain HTTP felett
  lehallgatható. A proxy adja tovább az eredeti `Host` fejlécet (nginx:
  `proxy_set_header Host $host;`), különben az élő konzol 403-mal elutasítja
  a kapcsolatot.
- A fájlkezelő minden művelete a szerver saját mappájára van korlátozva
  (path-traversal és symlink-escape védelemmel), de RCON jelszavak
  `backend/data/servers.json`-ban tárolódnak — ne kerüljön verziókezelésbe
  (a `.gitignore` már kizárja), és állítsd `chmod 600`-ra a fájl jogosultságát.

## Ismert korlátok

- Ha egy `start.sh` saját újraindító ciklust tartalmaz (`while true` a java process
  körül), a Stop gomb az in-game `stop` parancsot küldi, ami a JVM-et állítja le,
  de a wrapper script újraindíthatja. Ilyenkor a `screen -S <name> -X quit`
  (amit a dashboard 30 mp timeout után automatikusan megtesz) az egész
  session-t, és vele a wrapper scriptet is leállítja.
- Az asztali alkalmazás 3.0.8-as telepítőjében a beállító képernyő hibás. A kódban
  már javítva van, lásd a [desktop/README.md](desktop/README.md) fájlt.
- Linuxon a dashboard újraindítása nem érinti a futó Minecraft szervereket (azok a
  `screen` session-ökben tovább futnak), de a konzol WebSocket kapcsolat
  automatikusan újracsatlakozik pár másodpercen belül.

## License / Licenc

[MIT](LICENSE): szabadon használható, módosítható és terjeszthető, a szerzői jogi
sor és a licencszöveg megtartásával.

Free to use, modify and distribute, as long as the copyright and license notice
are kept.
