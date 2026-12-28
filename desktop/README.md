# Hearthost: the desktop app

For Windows and macOS. There are two ways to use it:

- **Make a server on this computer**: the app starts the backend that is packed with
  it. The dashboard can then only be reached from this computer (`127.0.0.1`).
- **Connect to an existing one**: the dashboard runs on another machine, usually Linux,
  and the app shows it.

On Windows the app also downloads Java. On macOS you have to install Java yourself, and
the playit.gg address is not available.

## First start

- **On this computer** there is nothing to fill in. Servers and data go into the
  `Hearthost` folder in your user folder. You can change this and the port under
  **Advanced**.
- **When connecting**, give the address and port (3000 by default) of the dashboard. The
  app checks it before saving.

On your own computer it does not ask for a password: at every start it makes a new
random secret that only the app and its own backend know, so other programs and websites
cannot sign in. A dashboard that was set up with a password in 3.x still asks for it.

You can save several places and switch between them in the **Connection** menu.

## While it runs

- The window has no system title bar. The top bar of the page takes its place, and
  `preload.js` draws the buttons and the "⋯" menu (macOS keeps its own three buttons).
  Questions come in a small window of their own (`ask.js`).
- Closing the window does not quit the app. It stays in the tray, or in the menu bar on
  macOS, and shows the state of the servers. Quit from the menu of that icon.
- If a server is running when you quit, it asks first, then saves the world and stops the
  servers before it closes.
- It looks for a new version at start, first on the dashboard, then on GitHub. It only
  tells you; nothing installs itself.

## Development

```bash
npm install        # in the root of the repository
cd desktop
npm install
npm start
```

## Making installers

```bash
npm run dist:mac   # .dmg, only on macOS
npm run dist:win   # .exe, needs Windows
```

Both first build the backend and the frontend and pack them with the app, so
`npm install` is needed in the root too. The result goes into `release/`. For a tag,
`.github/workflows/desktop-release.yml` makes both.

On Windows `scripts/build-setup.js` then puts that installer into Hearthost's own
window (`installer/Setup.cs` and `installer/look.xaml`). It uses the compiler and
the .NET that Windows already has. Setup files with `/S` install silently, but not
while Hearthost is open.

## Signing

The installers are **not signed**, because that needs paid certificates. So:

- macOS: the first start is blocked. Right-click the app, choose **Open**, then **Open**
  again. This is needed once.
- Windows: SmartScreen warns. Choose **More info**, then **Run anyway**.

With a certificate, remove `CSC_IDENTITY_AUTO_DISCOVERY` from the workflow and add the
certificate as a secret.
