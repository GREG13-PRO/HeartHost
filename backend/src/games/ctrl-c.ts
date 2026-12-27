import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Presses Ctrl+C in the console of another program, on Windows.
 *
 * It is the only way to stop a Valheim server that saves the world, and Windows
 * has no signal that does it: the key press goes to a console, and to everyone
 * sharing it. So a separate, hidden process joins the server's console, turns
 * the key off for itself, and presses it. The dashboard is not in that console
 * and never notices.
 */
const script = (pid: number) => `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Hearthost -Name Console -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern bool FreeConsole();
[DllImport("kernel32.dll")] public static extern bool AttachConsole(uint pid);
[DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
[DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(uint type, uint group);
'@
[void][Hearthost.Console]::FreeConsole()
if (-not [Hearthost.Console]::AttachConsole([uint32]${pid})) { exit 10 }
[void][Hearthost.Console]::SetConsoleCtrlHandler([IntPtr]::Zero, $true)
if (-not [Hearthost.Console]::GenerateConsoleCtrlEvent(0, 0)) { exit 11 }
Start-Sleep -Milliseconds 300
exit 0`;

export async function pressCtrlC(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) throw new Error(`Not a process id: ${pid}`);
  await execFileAsync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      Buffer.from(script(pid), "utf16le").toString("base64"),
    ],
    { windowsHide: true, timeout: 20_000 }
  );
}
