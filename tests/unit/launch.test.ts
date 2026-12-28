import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { InstanceFile } from "../../src/server/instance.ts";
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

test("앱이 입력을 닫으면 Studio와 개발 서버가 함께 끝난다", async () => {
  const child = spawn(process.execPath, ["src/server/main.ts", "--app", "--no-open", blog.root], { env: { ...process.env, STUDIO_DATA_DIR: blog.data }, stdio: ["pipe", "pipe", "inherit"] });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk));
  const exited = new Promise((resolve) => child.once("exit", resolve));
  await until(() => output.match(/token=/)?.[0], "시작하지 않았습니다.", 20_000);
  child.stdin.end();
  assert.equal(await exited, 0);
  await assert.rejects(readFile(path.join(blog.data, "instance.json")));
});
