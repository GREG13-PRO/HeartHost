#!/usr/bin/env node
"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

/**
 * Puts the installer electron-builder made into our own window (installer/Setup.cs)
 * and leaves the result under the same name.
 *
 * The compiler is the one that comes with Windows, so there is nothing to
 * install, here or on the machine that builds the releases.
 *
 * node scripts/build-setup.js [installer.exe] [unpacked size in bytes] [out.exe]
 */

const desktop = path.resolve(__dirname, "..");
const { version } = require("../package.json");
const { DICTIONARIES } = require("../strings.js");
const release = path.join(desktop, "release");
const inner = path.resolve(process.argv[2] ?? path.join(release, `Hearthost Setup ${version}.exe`));
const out = path.resolve(process.argv[4] ?? inner);

const WORDS = ["choose_sub", "advanced", "browse", "open", "retry", "cancel", ...Object.keys(DICTIONARIES.en).filter((key) => key.startsWith("inst_"))];

function sizeOf(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, entry) => {
    const file = path.join(dir, entry.name);
    return sum + (entry.isDirectory() ? sizeOf(file) : fs.statSync(file).size);
  }, 0);
}

/** An .ico is a short list in front of pictures; since Vista those can be PNGs. */
function iconFrom(png) {
  const width = png.readUInt32BE(16);
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(1, 4);
  head[6] = head[7] = width >= 256 ? 0 : width;
  head.writeUInt16LE(1, 10);
  head.writeUInt16LE(32, 12);
  head.writeUInt32LE(png.length, 14);
  head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), "hearthost-build-"));
try {
  const file = (name, content) => {
    const at = path.join(work, name);
    fs.writeFileSync(at, content);
    return at;
  };
  const size = process.argv[3] ?? sizeOf(path.join(release, "win-unpacked"));
  const strings = Object.entries(DICTIONARIES).flatMap(([lang, words]) => WORDS.map((key) => `${lang}\t${key}\t${words[key]}`));
  // electron-builder has already made one with every size in it.
  const made = path.join(release, ".icon-ico", "icon.ico");
  const icon = fs.existsSync(made) ? made : file("icon.ico", iconFrom(fs.readFileSync(path.join(desktop, "build", "icon.png"))));
  const installer = (name) => path.join(desktop, "installer", name);
  const resources = {
    inner,
    look: installer("look.xaml"),
    strings: file("strings.txt", strings.join("\n")),
    version: file("version.txt", version),
    size: file("size.txt", String(size)),
    "font-regular": installer("fonts/onest-regular.ttf"),
    "font-semibold": installer("fonts/onest-semibold.ttf"),
  };
  const numbers = file("Version.cs", `[assembly: System.Reflection.AssemblyVersion("${version}.0")]\n[assembly: System.Reflection.AssemblyFileVersion("${version}.0")]\n`);
  const net = path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319");
  const wpf = path.join(net, "WPF");
  const setup = path.join(work, "setup.exe");
  execFileSync(
    path.join(net, "csc.exe"),
    [
      "/nologo",
      "/target:winexe",
      "/optimize+",
      "/platform:x64",
      `/out:${setup}`,
      `/win32icon:${icon}`,
      `/win32manifest:${installer("setup.manifest")}`,
      ...["PresentationFramework.dll", "PresentationCore.dll", "WindowsBase.dll"].map((dll) => `/reference:${path.join(wpf, dll)}`),
      ...["System.dll", "System.Core.dll", "System.Xaml.dll", "System.Windows.Forms.dll"].map((dll) => `/reference:${path.join(net, dll)}`),
      ...Object.entries(resources).map(([name, at]) => `/resource:${at},${name}`),
      installer("Setup.cs"),
      numbers,
      // A file that photographs the window and presses its buttons.
      ...(process.env.SETUP_TEST ? ["/define:TEST", process.env.SETUP_TEST] : []),
    ],
    { stdio: "inherit" },
  );
  fs.copyFileSync(setup, out);
  console.log(`${path.basename(out)}: ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
