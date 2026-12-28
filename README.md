# Hearthost

Saját Minecraft-, Valheim-, Terraria- vagy más játékszerver pár kattintással,
amin a barátaiddal játszhatsz. Windowson egy alkalmazás, Linuxon egy böngészőből
kezelhető panel, egy vagy több szerverhez.

*(A 3.x verziókig Minecraft Dashboard volt a neve.)*

## Gyors kezdés Windowson

1. Töltsd le a `Hearthost.Setup` kezdetű fájlt a
   [legfrissebb kiadásból](https://github.com/GREG13-PRO/mc-dashboard/releases/latest),
   és telepítsd.
2. Válaszd a **Szervert készítek ezen a gépen** lehetőséget.
3. Add meg a szerver nevét és a Minecraft-verziót, fogadd el a Minecraft EULA-t,
   és nyomd meg a **Szerver létrehozása** gombot.

A Javát és a szervert a program letölti és beállítja, jelszó sem kell. Utána
megmutatja a címet, amit elküldhetsz a barátaidnak, és azt, hogy ki léphet be.

A telepítő nincs aláírva, ezért a Windows figyelmeztethet: **További információ** →
**Futtatás mindenképp**.

### Telefonról is

Minecraftnál a varázsló megkérdezi, honnan fogtok játszani:

- **Számítógépről (Java)**, Windowson és Linuxon is;
- **Telefonról, tabletről (Bedrock)**, a Mojang saját Bedrock-szerverével, egyelőre
  csak Windowson;
- **Mindkettőről, közös világban**: egy Java-szerver, amelyre a Geyser, a Floodgate
  és a ViaVersion telefonról is beenged. Ezeket a program letölti és frissíti.

A telefonos játékosok az Xbox-fiókjuk nevével kerülnek a listára. A konzolos
Minecraft általában nem enged szervercímet beírni.

A szerverek indulását és a belépési listát kipróbáltuk, valódi telefonnal és
távolról, nyilvános címmel belépni viszont még nem.

### Más játékok

Windowson a varázsló elején kiválaszthatod, melyik játékhoz készüljön a szerver.
A Minecrafton kívül ezek közül lehet, és mindegyikhez csak név és nehézség kell:

| Játék | Így lépnek be a barátaid | Letöltés | Memória a szervernek |
| --- | --- | --- | --- |
| Valheim | hatjegyű kóddal és jelszóval | 2 GB | 1,5 GB |
| Terraria | címmel, porttal és jelszóval | 60 MB | 0,6 GB |
| Core Keeper | játékazonosítóval (Game ID) | 500 MB | 1,1 GB |
| Palworld | címmel és jelszóval | 5,4 GB | 1,5 GB üresen |
| Rust | címmel, jelszó nélkül | 6 GB | 3 GB üresen, kis világgal |
| TeamSpeak 6 (beszélgetés) | címmel és jelszóval | 20 MB | 0,1 GB |

- A program a szervert a játék hivatalos forrásából tölti le, és minden indításkor
  frissíti.
- A **Valheim** és a **Core Keeper** porttovábbítás nélkül működik. A Valheim kódja
  indításkor változhat, a Core Keeper azonosítója mindig ugyanaz marad.
- A **Terrariához** távolról ugyanúgy kérhető nyilvános cím, mint a Minecrafthoz.
  Csak a számítógépes változattal lehet belépni.
- A **Core Keeperhez** a Steames változat kell. A világot leállításkor menti el,
  ezért másolatot is leállítva lehet készíteni róla. Hosszabb játéknál érdemes
  napi újraindítást ütemezni.
- A **TeamSpeak** szerveréhez el kell fogadni a készítője licencét. Távoli
  barátokhoz ingyenes nyilvános cím kérhető a playit.gg-től; ezen a beszélgetés
  megy, a fájlküldés nem. A szervert kipróbáltuk, de a TeamSpeak programjával
  belépni és a nyilvános címet használni még nem.
- A **Palworld** és a **Rust** szerverét egy 8 GB-os gépen próbáltuk ki, játékosok
  nélkül; velük több memória kell. A játékkal belépni még nem próbáltunk.
- A **Rustban** nincs jelszó: aki ismeri a címet, be tud lépni. 12 GB memória alatt
  kisebb világot kap. Nyilvános címet ehhez is lehet kérni a playit.gg-től, de
  másoknak előfordult, hogy a barátaik így nem tudtak belépni.
- Ha ugyanazon a gépen játszol is, a Valheimhez legalább 16 GB memória ajánlott.
- Modokat ezeknél egyelőre nem kezel, és Linuxon még nem érhetők el.

#### Újak, élesben még nem próbáltuk ki

Ezeket a készítők leírása alapján építettük be, és csak automata tesztekkel
ellenőriztük. Kettőnek a szerverét el is indítottuk, de nem jutott el odáig, hogy
be lehessen lépni: az **ARK: Survival Evolvednek** kevés volt a 8 GB memória, a
**7 Days to Die** pedig nem tudott bejelentkezni az Epic szolgáltatásába.

| Játék | Így lépnek be a barátaid | Letöltés | Memória a szervernek |
| --- | --- | --- | --- |
| ARK: Survival Evolved | a szerver nevével és jelszóval | 21 GB | legalább 12 GB |
| ARK: Survival Ascended | a konzolba illesztett címmel | 14 GB | legalább 14 GB |
| 7 Days to Die | címmel, porttal és jelszóval | 16 GB | legalább 8 GB |
| Farming Simulator 17, 19, 22, 25 | a farm nevével és jelszóval | nincs | legalább 8 GB |

- A távoli barátokhoz mindegyiknél kérhető ingyenes nyilvános cím a playit.gg-től,
  kivéve a Farming Simulatort.
- A Hearthost a **routert is meg tudja kérni** (UPnP), hogy engedje be a barátokat; a
  Farming Simulatorhoz ez kell. Akkor működik, ha a routerben be van kapcsolva az
  UPnP, és a szolgáltató saját nyilvános IP-címet ad.
- A **Farming Simulator** szerveréhez külön megvett, telepített példány kell. A
  farmot a játék saját weboldalán kell beállítani, elindítani és leállítani, a
  mentéseit is a játék kezeli.

> **New to running a Minecraft server?** Read
> [**Your first Minecraft server, start to finish**](docs/getting-started.md) —
> an English guide that assumes no prior knowledge and gets you from nothing to
> a world your friends can join.

## Mit tud

- **Játékok**: közel 90 játék listája keresővel és kategóriákkal. Mindegyiknél
  látszik, készíthető-e már hozzá szerver.
- **Szerverek**: indítás, leállítás, újraindítás összeomlás után, élő konzol,
  ütemezett feladatok, makrók. Telepítő Paper, Purpur, Vanilla, Fabric, Quilt,
  Forge, NeoForge, BungeeCord és Velocity szerverhez.
- **Alvás, ha üres**: ha 10 percig senki sincs bent, a szerver ment, leáll, és
  felszabadítja a memóriát. Ha valaki be akar lépni, magától elindul.
  Minecraftnál, Terrariánál, Palworldnél és Rustnál kapcsolható be. Az ébresztést
  a Palworld és a Rust saját programjával még nem próbáltuk ki.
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
- **Nyilvános cím**: beépített playit.gg alagút, porttovábbítás nélkül
  (Windowson és Linuxon).
- **Egyszerű és teljes nézet**: kezdőknek csak a legfontosabbak, egy gombbal
  minden más is előjön.

A felület kilenc nyelven érhető el. A böngésző mellett van
[asztali alkalmazás](desktop/README.md) és Android-app is; a telepítők a
[kiadások](https://github.com/GREG13-PRO/mc-dashboard/releases) között vannak.

## Hol fut

- **Windowson, a saját gépeden**: az alkalmazással. A szerver addig megy, amíg a
  Hearthost fut. Az ablak bezárható, a program a tálcán marad; kilépéskor előbb
  elmenti a világot, és leállítja a szervereket.
- **Linuxon, éjjel-nappal**: külön gépen vagy VPS-en. Itt a szerverek `screen`
  session-ökben futnak, ezért túlélik a panel leállását és újraindítását.

Az alábbi rész a linuxos telepítésről szól.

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

**Új szerver**: a varázsló a nevet, a verziót és a játékosnevedet kéri, a mappát,
a szabad portot, a memóriát és az RCON-t kitalálja. A **Haladó** rész alatt ezek
átírhatók. Minecraft-szervernél el kell fogadnod a Mojang EULA-ját.

**Meglévő szerver**: a varázsló Haladó részében a **Már van egy
szervermappám** gombbal. Ezt kell megadni:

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
  (amit a dashboard egy perc után automatikusan megtesz) az egész
  session-t, és vele a wrapper scriptet is leállítja.
- Linuxon a dashboard újraindítása nem érinti a futó Minecraft szervereket (azok a
  `screen` session-ökben tovább futnak), de a konzol WebSocket kapcsolat
  automatikusan újracsatlakozik pár másodpercen belül.

## License / Licenc

[MIT](LICENSE): szabadon használható, módosítható és terjeszthető, a szerzői jogi
sor és a licencszöveg megtartásával.

Free to use, modify and distribute, as long as the copyright and license notice
are kept.
