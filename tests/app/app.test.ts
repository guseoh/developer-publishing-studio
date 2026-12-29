// Builds and drives the real Windows app: npm run test:app
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { chromium, type Page } from "@playwright/test";
import { buildApp, createShortcuts } from "../../app/install.ts";
import { createBlog, type Fixture, post, until } from "../fixtures/blog.ts";

const skip = process.platform !== "win32";
const PORT = 9333;
const powershell = (script: string, env = {}) => execFileSync("powershell.exe", ["-NoProfile", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`], { env: { ...process.env, ...env }, encoding: "utf8" }).trim();
/** A picture of the whole screen, kept by CI. */
const picture = (name: string) => {
  if (!process.env.STUDIO_PICTURES) return;
  powershell("Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $i.Save($env:FILE)", { FILE: path.resolve(process.env.STUDIO_PICTURES, `${name}.png`) });
};
const [TAB, SHIFT, CTRL, ALT, ONE, W] = [0x09, 0x10, 0x11, 0x12, 0x31, 0x57];
/** Exercise native accelerators as well as the page's shortcut handler. */
async function press(page: Page, pid: number, code: string, ...keys: number[]) {
  // Observe the actual WebView2 event separately from the resulting UI change.
  const received = await page.evaluateHandle((code) => {
    const result = { event: null as KeyboardEvent | null };
    const listen = (event: KeyboardEvent) => {
      if (!event.isTrusted || event.code !== code) return;
      result.event = event;
      window.removeEventListener("keydown", listen, true);
    };
    window.addEventListener("keydown", listen, true);
    return result;
  }, code);
  try {
    powershell(`
      $ErrorActionPreference = 'Stop'
      Add-Type -Path 'tests/app/Keyboard.cs' -ReferencedAssemblies System.Windows.Forms
      $shell = New-Object -ComObject WScript.Shell
      [Studio.Keyboard]::Press((Get-Process -Id ${pid}).MainWindowHandle, [byte[]]@(${keys.join(", ")}), {
        [void]$shell.AppActivate(${pid})
      })`);
    const event = await until(() => received.evaluate(({ event }) => event && {
      ctrl: event.ctrlKey, shift: event.shiftKey, alt: event.altKey, handled: event.defaultPrevented
    }), `WebView2에 ${code} keydown이 도착하지 않았습니다.`);
    assert.deepEqual(event, { ctrl: keys.includes(CTRL), shift: keys.includes(SHIFT), alt: keys.includes(ALT), handled: true }, code);
  } finally {
    await received.dispose();
  }
}
/** The node processes that belong to this test's Studio or its blog. */
function trackServers(pid: number) {
  let server = 0;
  return () => {
    const processes = JSON.parse(powershell(`
      $nodes = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'main.ts.*--app|render.mjs' } | Select-Object ProcessId, ParentProcessId)
      ConvertTo-Json -InputObject $nodes -Compress`)) as { ProcessId: number; ParentProcessId: number }[];
    server ||= processes.find(p => p.ParentProcessId === pid)?.ProcessId ?? 0;
    return processes.filter(p => p.ParentProcessId === pid || (server && p.ParentProcessId === server)).length;
  };
}

let blog: Fixture;
let exe: string;
before(async () => {
  if (skip) return;
  blog = await createBlog({ "jpa/one.md": post("하나"), "jpa/two.md": post("둘") });
  exe = await buildApp(path.join(blog.data, "app 앱"));
});
after(() => blog?.remove());

const open = () => {
  const child = spawn(exe, { env: { ...process.env, STUDIO_DATA_DIR: blog.data, STUDIO_DEBUG_PORT: String(PORT) }, stdio: "ignore" });
  return { child, exited: new Promise<number | null>((resolve) => child.once("exit", resolve)) };
};

test("앱 창에서 쓰고, 닫으면 저장한 뒤 모두 끝난다", { skip, timeout: 120_000 }, async () => {
  const app = open();
  const servers = trackServers(app.child.pid!);
  let problem = "";
  try {
    const browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch((error: Error) => void (problem = error.message)), "앱 창이 열리지 않았습니다.", 40_000).catch((error: Error) => {
      throw new Error(`${error.message} ${problem}`);
    });
    const page = await until(() => browser.contexts()[0]?.pages().find((entry) => entry.url().startsWith("http://127.0.0.1")), "Studio 화면이 열리지 않았습니다.", 30_000);
    await page.getByLabel("폴더 경로").fill(blog.root);
    await page.getByRole("button", { name: "열기" }).click();
    await page.getByRole("button", { name: "허용하고 열기" }).click();
    await page.getByRole("button", { name: "하나" }).click();
    await page.locator(".stage").getByText("본문입니다.").waitFor();
    const title = () => powershell(`(Get-Process -Id ${app.child.pid}).MainWindowTitle`);
    await until(() => title() === "하나 - Inkit", "창 제목이 글 제목을 따르지 않습니다.");
    picture("app");

    // A second start shows the open window instead of another one.
    const again = open();
    assert.equal(await again.exited, 0);
    assert.equal(servers(), 2);

    await page.getByRole("button", { name: "둘" }).click();
    const tab = () => page.locator(".tab-open[aria-current=page]").textContent();
    await until(async () => (await tab()) === "둘", "탭이 열리지 않았습니다.");
    await page.getByRole("textbox", { name: "Markdown 원문" }).click();
    await press(page, app.child.pid!, "Tab", CTRL, TAB);
    await until(async () => (await tab()) === "하나", "Ctrl+Tab이 탭을 옮기지 않았습니다.");
    await press(page, app.child.pid!, "Tab", CTRL, SHIFT, TAB);
    await until(async () => (await tab()) === "둘", "Ctrl+Shift+Tab이 탭을 옮기지 않았습니다.");
    picture("tabs");
    await press(page, app.child.pid!, "KeyW", CTRL, W);
    await until(async () => (await tab()) === "하나", "Ctrl+W가 탭을 닫지 않았습니다.");
    assert.equal(await page.locator(".tab").count(), 1);
    await press(page, app.child.pid!, "Digit1", ALT, ONE);
    await until(async () => !(await page.locator(".posts").isVisible()), "Alt+1이 글 목록을 접지 않았습니다.");

    await page.getByRole("textbox", { name: "Markdown 원문" }).click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("닫기 직전 문장");
    // What the close button does: it asks, and the page saves before it agrees.
    execFileSync("taskkill", ["/PID", String(app.child.pid)]);
    assert.equal(await app.exited, 0);
    assert.equal(await readFile(blog.file("jpa/one.md"), "utf8"), `${post("하나")}닫기 직전 문장`);
    await until(() => servers() === 0, "앱을 닫았는데 서버가 남았습니다.", 15_000);
  } catch (error) {
    picture("failed");
    console.log(await readFile(path.join(blog.data, "app.log"), "utf8").catch(() => "app.log 없음"));
    throw error;
  } finally {
    app.child.kill();
  }
});

test("앱이 강제로 끝나도 서버가 남지 않는다", { skip, timeout: 60_000 }, async () => {
  const app = open();
  const servers = trackServers(app.child.pid!);
  await until(() => servers() > 0, "서버가 시작되지 않았습니다.", 30_000);
  app.child.kill();
  await app.exited;
  await until(() => servers() === 0, "서버가 남았습니다.", 15_000);
});

test("바로가기는 앱을 자체 아이콘으로 연다", { skip }, async () => {
  const folder = path.join(blog.root, "바탕 화면 & 'x'");
  await mkdir(folder);
  const [file = ""] = await createShortcuts(exe, folder);
  assert.equal(path.dirname(file), folder);
  const target = powershell("$l = (New-Object -ComObject Shell.Application).NameSpace([object](Split-Path -LiteralPath $env:LINK)).ParseName((Split-Path -Leaf $env:LINK)).GetLink; $l.Path", { LINK: file });
  assert.equal(target.toLowerCase(), exe.toLowerCase());
  // The colour of the icon's background, which Node's or the default icon does not have.
  const colour = powershell("Add-Type -AssemblyName System.Drawing; $c = [Drawing.Icon]::ExtractAssociatedIcon($env:EXE).ToBitmap().GetPixel(16, 3); '{0:x2}{1:x2}{2:x2}' -f $c.R, $c.G, $c.B", { EXE: exe });
  assert.equal(colour, "111111");
});
