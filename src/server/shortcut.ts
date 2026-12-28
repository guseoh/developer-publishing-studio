// npm run shortcut: puts "Developer Publishing Studio" on the Windows desktop.
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Paths arrive through the environment, so no character in them is read as code.
// The usual WScript.Shell turns Hangul in paths into "??" on some systems. Explorer's
// own object does not, but it can only edit a shortcut file that already exists.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$folder = if ($env:STUDIO_FOLDER) { $env:STUDIO_FOLDER } else { [Environment]::GetFolderPath('Desktop') }
$name = 'Developer Publishing Studio.lnk'
$file = Join-Path $folder $name
[IO.File]::WriteAllBytes($file, [byte[]]@())
$link = (New-Object -ComObject Shell.Application).NameSpace([object]$folder).ParseName($name).GetLink
$link.Path = $env:STUDIO_NODE
$link.Arguments = '"' + $env:STUDIO_MAIN + '"'
$link.WorkingDirectory = $env:STUDIO_ROOT
$link.ShowCommand = 7
$link.Save()
$file
`;

/** Creates the shortcut and returns its path. It starts Studio in a minimised window. */
export async function createShortcut(folder = ""): Promise<string> {
  const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SCRIPT, "utf16le").toString("base64")], {
    windowsHide: true,
    env: { ...process.env, STUDIO_FOLDER: folder, STUDIO_NODE: process.execPath, STUDIO_MAIN: path.join(root, "src", "server", "main.ts"), STUDIO_ROOT: root }
  });
  return stdout.trim();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.platform === "win32") console.log(`바로가기를 만들었습니다: ${await createShortcut()}\n끝낼 때는 작업 표시줄에 최소화된 Studio 창을 닫으세요.`);
  else console.log("바탕화면 바로가기는 Windows에서만 만들 수 있습니다. npm start로 실행해 주세요.");
}
