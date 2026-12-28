// npm run shortcut: puts "Developer Publishing Studio" on the Windows desktop.
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// Paths arrive through the environment, so no character in them is read as code.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$folder = if ($env:STUDIO_FOLDER) { $env:STUDIO_FOLDER } else { [Environment]::GetFolderPath('Desktop') }
$file = Join-Path $folder 'Developer Publishing Studio.lnk'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($file)
$link.TargetPath = $env:STUDIO_NODE
$link.Arguments = '"' + $env:STUDIO_MAIN + '"'
$link.WorkingDirectory = $env:STUDIO_ROOT
$link.WindowStyle = 7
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
