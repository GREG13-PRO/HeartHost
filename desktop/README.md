# Minecraft Dashboard — asztali alkalmazás

A dashboard asztali változata Windowsra és macOS-re. Kétféleképpen használható:

- **Csatlakozás meglévő szerverhez**: a dashboard egy másik gépen fut (jellemzően
  Linuxon, a Minecraft-szerverek mellett), az app pedig megjeleníti.
- **Saját szerver**: az app a csomagolt backendet ezen a gépen indítja el. A panel
  ilyenkor csak erről a gépről érhető el (`127.0.0.1`).

> **Ismert hibák a 3.0.8-ban**
>
> - A beállító képernyő (`setup.html`) szkriptje szintaktikai hibás, ezért a
>   gombjai nem működnek, és új kapcsolatot nem lehet felvenni. A már elmentett
>   profilokat ez nem érinti.
> - A telepítőbe csak a backend kerül bele, a felület (`frontend/dist`) nem, így a
>   Saját szerver mód telepített appban nem tudja megjeleníteni a panelt.
>
> A javításig nyisd meg a dashboardot böngészőből.

## Első indítás

Az app megkérdezi, melyik módot szeretnéd:

- **Csatlakozásnál** a dashboard címét és portját (alapértelmezés: 3000) kell
  megadni. Mentés előtt ellenőrzi, és hibaüzenetet ad, ha nem érhető el.
- **Saját szervernél** egy adatmappát, egy portot és egy legalább 8 karakteres
  admin jelszót. A felhasználónév `admin`.

Több kapcsolat is elmenthető. Váltani a **Kapcsolat → Szerverprofilok**, újat
felvenni a **Kapcsolat → Új szerver hozzáadása…** menüben lehet.

## Működés közben

- Az ablak bezárása nem lépteti ki az appot: a tálcán (macOS-en a menüsorban) fut
  tovább, és mutatja a szerverek állapotát. Kilépni az ikon menüjéből lehet.
- Saját szerver módban a kilépés a beépített dashboardot is leállítja, ezért
  előtte állítsd le a futó Minecraft-szervereket.
- Az app induláskor új verziót keres, először a dashboardon, aztán a GitHubon. Csak
  szól róla, magától nem telepít semmit.

## Fejlesztés

```bash
npm install        # a repó gyökerében
cd desktop
npm install
npm start
```

## Telepítők készítése

```bash
npm run dist:mac   # .dmg (csak macOS-en fut le)
npm run dist:win   # .exe (Windows runner kell hozzá, lásd a workflow-t)
```

Mindkettő előbb lefordítja és a `backend-bundle/` mappába csomagolja a backendet,
ehhez a gyökérben is kell az `npm install`.

A kimenet a `release/` mappába kerül. Tagre a
`.github/workflows/desktop-release.yml` mindkettőt legyártja.

## Aláírás

A build **nincs aláírva** — nincs hozzá Apple Developer ID, sem Windows
tanúsítvány. Ezért:

- macOS: első indításkor a Gatekeeper blokkolja. Jobb klikk az appra →
  **Megnyitás** → **Megnyitás**. Ezt egyszer kell megtenni.
- Windows: a SmartScreen figyelmeztet. **További információ** → **Futtatás
  mindenképp**.

Aláírt build csak fizetős fejlesztői tanúsítvánnyal lehetséges; ha az egyszer
meglesz, a workflow-ban a `CSC_IDENTITY_AUTO_DISCOVERY` kikapcsolását kell
visszavonni és a tanúsítványt titokként megadni.
