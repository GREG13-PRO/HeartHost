# Hearthost — asztali alkalmazás

Windowsra és macOS-re. Kétféleképpen használható:

- **Szervert készítek ezen a gépen**: az app a csomagolt backendet ezen a gépen
  indítja el. A panel ilyenkor csak erről a gépről érhető el (`127.0.0.1`).
- **Csatlakozom egy meglévőhöz**: a panel egy másik gépen fut (jellemzően Linuxon,
  a szerverek mellett), az app pedig megjeleníti.

Windowson a Javát is letölti a program. macOS-en ezt neked kell telepíteni, és a
playit.gg alagút ott nem érhető el.

## Első indítás

- **Saját gépen** nem kell megadni semmit. A szerverek és az adatok alapból a
  felhasználói mappádban, a `Hearthost` mappába kerülnek; ez és a port a
  **Haladó** rész alatt írható át.
- **Csatlakozásnál** a panel címét és portját (alapértelmezés: 3000) kell megadni.
  Mentés előtt ellenőrzi, és szól, ha nem érhető el.

Saját gépen nem kér jelszót: minden indításkor új, véletlen titkot készít, amit
csak az app és a saját backendje ismer. Más programok és weboldalak ezért nem
tudnak belépni. A 3.x-ben jelszóval beállított panel továbbra is kéri a jelszavát.

Több hely is elmenthető, ezek között a **Kapcsolat** menüben lehet váltani.

## Működés közben

- Az ablaknak nincs rendszer-címsora: a felület felső sávja a fejléc, a gombjait
  és a „⋯” menüt a `preload.js` rajzolja minden oldalra (macOS-en a rendszer
  három gombja marad). A kérdések saját kis ablakban jönnek (`ask.js`)
- Az ablak bezárása nem lépteti ki az appot: a tálcán (macOS-en a menüsorban) fut
  tovább, és mutatja a szerverek állapotát. Kilépni az ikon menüjéből lehet.
- Kilépéskor rákérdez, ha fut szerver, aztán elmenti a világot, leállítja a
  szervereket, és csak utána záródik be.
- Az app induláskor új verziót keres, először a panelen, aztán a GitHubon. Csak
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

Mindkettő előbb lefordítja a backendet és a felületet, és becsomagolja őket az app
mellé. Ehhez a gyökérben is kell az `npm install`.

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
