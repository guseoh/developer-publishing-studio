import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { InstanceFile } from "../../src/server/instance.ts";
import { createShortcut } from "../../src/server/shortcut.ts";
import { createBlog, type Fixture, until } from "../fixtures/blog.ts";

let blog: Fixture;
beforeEach(async () => { blog = await createBlog(); });
afterEach(() => blog.remove());

function start(...args: string[]) {
  const child = spawn(process.execPath, ["src/server/main.ts", "--no-open", ...args], { env: { ...process.env, STUDIO_DATA_DIR: blog.data }, stdio: ["ignore", "pipe", "inherit"] });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  return { child, exited, output: () => output, url: () => until(() => output.match(/http:\S+token=\S+/)?.[0], "시작하지 않았습니다.", 20_000) };
}

test("다시 실행하면 이미 켜진 Studio를 연다", async () => {
  const first = start(blog.root);
  try {
    const url = await first.url();
    const again = start();
    await again.exited;
    assert.match(again.output(), /이미 실행 중/);
    assert.equal(await again.url(), url);
    assert.equal(await new InstanceFile(blog.data).running(blog.root), url);
    assert.equal(await new InstanceFile(blog.data).running(path.dirname(blog.root)), null);
    if (process.platform !== "win32") assert.equal((await stat(path.join(blog.data, "instance.json"))).mode & 0o777, 0o600);
  } finally {
    first.child.kill("SIGTERM");
    await first.exited;
  }
  // Windows ends the process at once, which leaves the file; it must not be trusted then.
  assert.equal(await new InstanceFile(blog.data).running(), null);
  if (process.platform !== "win32") await assert.rejects(readFile(path.join(blog.data, "instance.json")));
});

test("Windows 바로가기는 이 Studio를 실행한다", { skip: process.platform !== "win32" }, async () => {
  const folder = path.join(await realpath(blog.root), "바탕 화면 & 'x'");
  await mkdir(folder);
  const file = await createShortcut(folder);
  assert.equal(path.dirname(file), folder);
  const script = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; $l = (New-Object -ComObject Shell.Application).NameSpace([object](Split-Path -LiteralPath $env:LINK)).ParseName((Split-Path -Leaf $env:LINK)).GetLink; $l.Path; $l.Arguments; $l.WorkingDirectory; $l.ShowCommand";
  const lines = execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { env: { ...process.env, LINK: file }, encoding: "utf8" }).trim().split(/\r?\n/);
  assert.equal(lines[0]?.toLowerCase(), process.execPath.toLowerCase());
  assert.equal(lines[1], `"${path.resolve("src/server/main.ts")}"`);
  assert.equal(lines[2], path.resolve("."));
  assert.equal(lines[3], "7");
});
