import path from "node:path";
import type { Launch } from "./game";

/**
 * Starts a program that insists on a console window of its own, without the
 * window staying in front of anybody.
 *
 * The servers of Valve's older games are such: they open a console by
 * themselves, and being started hidden does not reach it. Left open it invites
 * closing, which ends the server. So a hidden PowerShell starts the program,
 * puts its window away the moment there is one, and stays until it ends: for
 * the rest of this program, that is the server.
 */

const quoted = (text: string) => `'${text.replace(/['\u2018-\u201b]/g, "$&$&")}'`;

export const hiddenConsoleScript = (exe: string, args: string[], cwd: string): string => `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -Namespace Hearthost -Name Window -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int how);'
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = ${quoted(exe)}
$start.Arguments = ${quoted(args.join(" "))}
$start.WorkingDirectory = ${quoted(cwd)}
$start.UseShellExecute = $true
$start.WindowStyle = 'Hidden'
$server = [System.Diagnostics.Process]::Start($start)
for ($i = 0; $i -lt 3000 -and -not $server.HasExited; $i++) {
  $server.Refresh()
  if ($server.MainWindowHandle -ne 0) { [void][Hearthost.Window]::ShowWindow($server.MainWindowHandle, 0); break }
  Start-Sleep -Milliseconds 10
}
$server.WaitForExit()
exit $server.ExitCode`;

/** The arguments must not need quotes: no spaces, and nothing somebody typed. */
export function inHiddenConsole(exe: string, args: string[], cwd: string): Launch {
  if (args.some((arg) => !/^[\w+.:-]+$/.test(arg))) throw new Error("An argument would need quotes.");
  const script = hiddenConsoleScript(exe, args, cwd);
  return {
    command: path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    args: [
      "-NoProfile",
      "-NonInteractive",
      ...["-ExecutionPolicy", "Bypass"],
      ...["-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
    ],
    cwd,
    env: {},
  };
}
