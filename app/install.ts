// npm run app: builds the Windows app on this computer and puts it on the desktop.
// It only uses what Windows brings (the C# compiler, tar, the WebView2 runtime)
// and Microsoft's WebView2 library, whose exact file is checked below.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { dataDirectory } from "../src/server/files.ts";

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const windows = process.env.SystemRoot ?? "C:\\Windows";
const NAME = "Developer Publishing Studio";
const WEBVIEW = {
  url: "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg",
  sha256: "ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b",
  files: ["lib/net462/Microsoft.Web.WebView2.Core.dll", "lib/net462/Microsoft.Web.WebView2.WinForms.dll", "runtimes/win-x64/native/WebView2Loader.dll"]
};

// Paths arrive through the environment, so no character in them is read as code.
// The usual WScript.Shell turns Hangul in paths into "??" on some systems. Explorer's
// own object does not, but it can only edit a shortcut file that already exists.
const SHORTCUTS = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$folders = if ($env:STUDIO_FOLDER) { @($env:STUDIO_FOLDER) } else { @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) }
foreach ($folder in $folders) {
  $name = $env:STUDIO_NAME + '.lnk'
  $file = Join-Path $folder $name
  [IO.File]::WriteAllBytes($file, [byte[]]@())
  $link = (New-Object -ComObject Shell.Application).NameSpace([object]$folder).ParseName($name).GetLink
  $link.Path = $env:STUDIO_EXE
  $link.WorkingDirectory = Split-Path -LiteralPath $env:STUDIO_EXE
  $link.Save()
  $file
}
`;

/** Builds the app into Studio's data folder and returns the path of its exe. */
export async function buildApp(target = path.join(dataDirectory(), "app")): Promise<string> {
  const work = await mkdtemp(path.join(tmpdir(), "studio-app-"));
  try {
    const archive = path.join(work, "webview2.zip");
    await writeFile(archive, await download());
    await run(path.join(windows, "System32", "tar.exe"), ["-xf", archive, "-C", work, ...WEBVIEW.files], { windowsHide: true });
    const libraries = WEBVIEW.files.map((file) => path.join(work, file));
    const built = path.join(work, `${NAME}.exe`);
    const source = (name: string) => path.join(root, "app", name);
    await run(path.join(windows, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), [
      "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001", "/warnaserror+",
      `/win32icon:${source("studio.ico")}`, `/win32manifest:${source("app.manifest")}`,
      ...libraries.slice(0, 2).map((file) => `/reference:${file}`), `/out:${built}`, source("Studio.cs")
    ], { windowsHide: true }).catch((error: Error & { stdout?: string }) => {
      throw new Error(`앱을 만들지 못했습니다.\n${error.stdout?.trim() || error.message}`);
    });
    await mkdir(target, { recursive: true });
    for (const file of [...libraries, built]) {
      await copyFile(file, path.join(target, path.basename(file))).catch((error: NodeJS.ErrnoException) => {
        if (["EBUSY", "EPERM", "EACCES"].includes(error.code ?? "")) throw new Error("Studio가 열려 있어 바꾸지 못했습니다. Studio를 닫고 다시 실행해 주세요.");
        throw error;
      });
    }
    await writeFile(path.join(target, "studio.txt"), `${process.execPath}\r\n${root}\r\n`);
    return path.join(target, `${NAME}.exe`);
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** Puts the app on the desktop and in the Start menu, or only in `folder`. */
export async function createShortcuts(exe: string, folder = ""): Promise<string[]> {
  const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(SHORTCUTS, "utf16le").toString("base64")], {
    windowsHide: true, env: { ...process.env, STUDIO_FOLDER: folder, STUDIO_EXE: exe, STUDIO_NAME: NAME }
  });
  return stdout.trim().split(/\r?\n/);
}

async function download(): Promise<Buffer> {
  // Kept for the next update, and for computers that build it without a network.
  const kept = path.join(dataDirectory(), "webview2.nupkg");
  const matches = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex") === WEBVIEW.sha256;
  const old = await readFile(kept).catch(() => null);
  if (old && matches(old)) return old;
  const response = await fetch(WEBVIEW.url).catch((error: Error) => {
    throw new Error(`WebView2 라이브러리를 내려받지 못했습니다. 인터넷 연결을 확인해 주세요. (${error.message})`);
  });
  if (!response.ok) throw new Error(`WebView2 라이브러리를 내려받지 못했습니다(${response.status}).`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!matches(bytes)) throw new Error("내려받은 WebView2 라이브러리가 예상한 파일과 달라 사용하지 않았습니다.");
  await mkdir(path.dirname(kept), { recursive: true });
  await writeFile(kept, bytes);
  return bytes;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.platform !== "win32") {
    console.log("앱은 Windows에서만 만들 수 있습니다. 다른 환경에서는 npm start로 실행해 주세요.");
  } else {
    try {
      const shortcuts = await createShortcuts(await buildApp());
      console.log(`앱을 설치했습니다.\n${shortcuts.map((file) => `  ${file}`).join("\n")}\n이제 바탕화면이나 시작 메뉴에서 열면 됩니다.`);
    } catch (error) {
      console.error((error as Error).message);
      process.exitCode = 1;
    }
  }
}
