import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { FastifyInstance } from "fastify";
import type { StudioEvent, StudioState } from "../../src/shared/types.ts";
import { createApp } from "../../src/server/app.ts";
import { parseCheckOutput } from "../../src/server/checks.ts";
import { parseDevFile } from "../../src/server/preview.ts";
import { Studio } from "../../src/server/studio.ts";
import { createBlog, type Fixture, post, until } from "../fixtures/blog.ts";

const port = 4400;
const origin = `http://127.0.0.1:${port}`;
let blog: Fixture;
let studio: Studio;
let app: FastifyInstance;
let events: StudioEvent[];

beforeEach(async () => {
  blog = await createBlog({ "jpa/one.md": post("하나") });
  studio = new Studio(blog.data);
  events = [];
  studio.subscribe((event) => events.push(event));
  const webDir = path.join(blog.data, "web");
  await mkdir(webDir, { recursive: true });
  await writeFile(path.join(webDir, "index.html"), "<!doctype html>studio");
  ({ app } = createApp({ studio, port, webDir, token: "secret" }));
});
afterEach(async () => {
  await studio.close();
  await app.close();
  await blog.remove();
});

type Call = { method?: "GET" | "POST" | "PUT"; body?: object; headers?: Record<string, string> };
const call = (url: string, { method = "GET", body, headers = {} }: Call = {}) => app.inject({
  method, url,
  headers: { host: `127.0.0.1:${port}`, cookie: `studio_${port}=secret`, ...(method === "GET" ? {} : { origin }), ...headers },
  ...(body ? { payload: body } : {})
});
const openAndTrust = async () => {
  const state = (await call("/api/project", { method: "POST", body: { path: blog.root } })).json<StudioState>();
  return call("/api/project/trust", { method: "POST", body: { fingerprint: state.project?.fingerprint } });
};

test("토큰·출처·주소가 맞지 않으면 거절한다", async () => {
  assert.equal((await call("/api/state")).statusCode, 200);
  assert.equal((await call("/api/state", { headers: { cookie: "" } })).statusCode, 401);
  assert.equal((await call("/api/state", { headers: { cookie: `studio_${port}=wrong!` } })).statusCode, 401);
  assert.equal((await call("/api/state", { headers: { host: "evil.example" } })).statusCode, 403);
  assert.equal((await call("/api/state", { headers: { origin: "http://127.0.0.1:4321" } })).statusCode, 403);
  assert.equal((await call("/api/project", { method: "POST", body: { path: "/" }, headers: { origin: "https://evil.example" } })).statusCode, 403);
  assert.equal((await app.inject({ method: "POST", url: "/api/check", headers: { host: `127.0.0.1:${port}`, cookie: `studio_${port}=secret` } })).statusCode, 403);
});

test("처음 연 주소의 토큰은 쿠키로 옮기고 주소에서 지운다", async () => {
  const response = await call("/?token=secret", { headers: { cookie: "" } });
  assert.equal(response.statusCode, 302);
  assert.equal(response.headers.location, "/");
  assert.match(String(response.headers["set-cookie"]), /^studio_4400=secret; HttpOnly; SameSite=Strict/);
  assert.equal((await call("/?token=wrong", { headers: { cookie: "" } })).headers["set-cookie"], undefined);
  assert.match(String((await call("/")).headers["content-security-policy"]), /frame-ancestors 'none'/);
});

test("허용하기 전에는 블로그의 명령을 실행하지 않는다", async () => {
  await writeFile(path.join(blog.root, "check.mjs"), `import { writeFileSync } from "node:fs"; writeFileSync("ran", "");`);
  const state = (await call("/api/project", { method: "POST", body: { path: blog.root } })).json<StudioState>();
  assert.equal(state.project?.trusted, false);
  assert.deepEqual(state.project?.commands, ["node check.mjs", "node format.mjs", "node new.mjs", "astro dev"]);
  assert.equal((await call("/api/posts")).statusCode, 403);
  await new Promise((resolve) => setTimeout(resolve, 400));
  await assert.rejects(readFile(path.join(blog.root, "ran")));
});

test("허용한 뒤 명령이 바뀌면 다시 묻는다", async () => {
  assert.equal((await openAndTrust()).json<StudioState>().project?.trusted, true);
  const again = new Studio(blog.data);
  try {
    await again.openLast();
    assert.equal((await again.state()).project?.trusted, true);
    const file = path.join(blog.root, "studio.config.json");
    await writeFile(file, (await readFile(file, "utf8")).replace("check.mjs", "other.mjs"));
    await again.openLast();
    const state = await again.state();
    assert.equal(state.project?.trusted, false);
    await assert.rejects(again.trust("화면에 보이던 옛 값"), { code: "changed" });
  } finally {
    await again.close();
  }
});

test("열 수 없는 폴더는 이유를 알린다", async () => {
  const open = async (folder: string) => (await call("/api/project", { method: "POST", body: { path: folder } })).json<{ message: string }>().message;
  assert.match(await open(path.join(blog.root, "없음")), /폴더를 찾을 수 없습니다/);
  assert.match(await open(blog.data), /studio\.config\.json이 없습니다/);
  const file = path.join(blog.root, "studio.config.json");
  const config = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
  for (const [change, message] of [
    [{ protocol: 2 }, /Studio를 업데이트/], [{ protocol: 0 }, /블로그를 업데이트/],
    [{ contentDir: "../.." }, /블로그 폴더 안/], [{ commands: { ...(config.commands as object), check: ["sh", "x"] } }, /node로 시작/]
  ] as const) {
    await writeFile(file, JSON.stringify({ ...config, ...change }));
    assert.match(await open(blog.root), message);
  }
});

test("저장하면 검사가 다시 돌고 문제와 미리보기 주소가 나온다", async () => {
  await openAndTrust();
  await until(async () => (await studio.state()).check.state === "done");
  assert.deepEqual((await studio.state()).check.urls, { "jpa/one.md": "/blog/jpa/one/" });
  const document = (await call("/api/posts/jpa/one.md")).json<{ source: string; hash: string }>();
  const saved = await call("/api/posts/jpa/one.md", { method: "PUT", body: { source: document.source.replace("본문입니다.", "[[없는 글]]"), baseHash: document.hash } });
  assert.equal(saved.statusCode, 200);
  const issue = await until(async () => (await studio.state()).check.issues[0]);
  assert.deepEqual(issue, { file: "jpa/one.md", line: 12, rule: "wikilink", severity: "block", message: "연결할 수 없는 링크입니다: [[없는 글]]" });
});

test("다른 프로그램의 변경과 삭제를 알린다", async () => {
  await openAndTrust();
  await writeFile(blog.file("jpa/new.md"), post("새 글"));
  const added = await until(() => events.find((event) => event.type === "file" && event.path === "jpa/new.md"));
  assert.ok(added.type === "file" && added.hash);
});

test("미리보기 서버를 시작하고, 끝날 때 직접 시작한 것만 끝낸다", async () => {
  await openAndTrust();
  const running = await until(async () => {
    const { preview } = await studio.state();
    return preview.state === "running" ? preview : null;
  });
  assert.equal(running.owned, true);
  const pid = JSON.parse(await readFile(path.join(blog.root, ".astro/dev.json"), "utf8")).pid as number;

  const second = new Studio(blog.data);
  await second.openLast();
  const joined = await until(async () => {
    const { preview } = await second.state();
    return preview.state === "running" ? preview : null;
  });
  assert.deepEqual([joined.url, joined.owned], [running.url, false]);
  await second.close();
  assert.doesNotThrow(() => process.kill(pid, 0));

  await studio.close();
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }, "직접 시작한 서버가 남아 있습니다.");
});

test("남아 있는 dev.json을 믿지 않는다", async () => {
  await mkdir(path.join(blog.root, ".astro"), { recursive: true });
  await writeFile(path.join(blog.root, ".astro/dev.json"), JSON.stringify({ pid: process.pid, url: "http://127.0.0.1:1", startedAt: "2020-01-01" }));
  await openAndTrust();
  const { preview } = await until(async () => {
    const state = await studio.state();
    return state.preview.state === "running" ? state : null;
  });
  assert.notEqual(preview.url, "http://127.0.0.1:1");
});

test("미리보기는 내 컴퓨터의 주소만 받는다", () => {
  const file = (url: string) => parseDevFile(JSON.stringify({ pid: 1, url, startedAt: "2026-01-01" }));
  assert.equal(file("http://localhost:4321/")?.url, "http://localhost:4321");
  for (const bad of ["https://evil.example", "http://evil.example:4321", "javascript:alert(1)", "http://127.0.0.1.evil.example"]) assert.equal(file(bad), null, bad);
  assert.equal(parseDevFile("{"), null);
});

test("약속과 다른 검사 결과는 오류로 알린다", async () => {
  assert.throws(() => parseCheckOutput("ok", ""), /JSON이 아닌/);
  assert.throws(() => parseCheckOutput('{"protocol":2,"posts":[],"issues":[]}', ""), /형식과 다릅니다/);
  assert.deepEqual(parseCheckOutput('{"protocol":1,"posts":[{"path":"a.md","url":"//evil"}],"issues":[]}', "").urls, {});
  await writeFile(path.join(blog.root, "check.mjs"), `console.error("boom"); process.exit(3);`);
  await openAndTrust();
  const check = await until(async () => {
    const state = await studio.state();
    return state.check.state === "failed" ? state.check : null;
  });
  assert.match(check.message ?? "", /boom/);
});

test("포맷은 저장하지 않은 내용에 적용한다", async () => {
  await openAndTrust();
  const response = await call("/api/format", { method: "POST", body: { source: "가\n\n\n\n나\n" } });
  assert.deepEqual(response.json(), { source: "가\n\n나\n" });
});
