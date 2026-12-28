import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { FastifyInstance } from "fastify";
import type { Library, StudioEvent, StudioState } from "../../src/shared/types.ts";
import { createApp } from "../../src/server/app.ts";
import { parseCheckOutput } from "../../src/server/checks.ts";
import { Renderer } from "../../src/server/renderer.ts";
import { loadProject } from "../../src/server/project.ts";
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
  assert.deepEqual(state.project?.commands, ["node check.mjs", "node format.mjs", "node new.mjs", "node render.mjs", "node verify.mjs"]);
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

test("저장하면 검사가 다시 돌고 문제와 글 주소가 나온다", async () => {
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

const render = (source: string, target = "jpa/one.md") => call(`/api/render/${target}`, { method: "POST", body: { source } });

test("블로그의 명령으로 본문을 그리고, 닫으면 함께 끝낸다", async () => {
  await openAndTrust();
  const { pid } = studio.workspace.renderer;
  assert.ok(pid, "여는 동안 미리 시작한다");
  assert.deepEqual((await render("---\ntitle: x\n---\n\n## 제목\n")).json(), { html: "<!--line:5-->\n<h2>제목</h2>" });
  const answers = await Promise.all(["가", "나", "다"].map((text) => render(text)));
  assert.deepEqual(answers.map((answer) => answer.json<{ html: string }>().html.slice(-8)), ["<p>가</p>", "<p>나</p>", "<p>다</p>"].map((html) => html.slice(-8)));
  assert.equal(studio.workspace.renderer.pid, pid);
  assert.equal((await render("가", "..%2F..%2Fx.md")).statusCode, 400);
  await studio.close();
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }, "미리보기 프로세스가 남아 있습니다.");
});

test("본문을 그리지 못한 이유를 알리고, 멈춘 명령은 다시 시작한다", async () => {
  await openAndTrust();
  const wrong = await render("해석 불가");
  assert.deepEqual([wrong.statusCode, wrong.json<{ message: string }>().message], [422, "잘못된 문법입니다."]);
  const crashed = await render("렌더러 종료");
  assert.equal(crashed.statusCode, 502);
  assert.match(crashed.json<{ message: string }>().message, /plugin crashed/);
  assert.equal((await render("다시")).statusCode, 200);

  await writeFile(path.join(blog.root, "render.mjs"), "setInterval(() => {}, 1000)");
  const slow = new Renderer(await loadProject(blog.root), 300);
  await assert.rejects(slow.render("jpa/one.md", "가"), /안에 끝나지 않았습니다/);
  slow.close();
  await assert.rejects(slow.render("jpa/one.md", "가"), /닫혔습니다/);
});

test("미리보기 명령이 없는 블로그는 업데이트를 권한다", async () => {
  const file = path.join(blog.root, "studio.config.json");
  const config = JSON.parse(await readFile(file, "utf8")) as { commands: { render?: string[] } };
  const before = await loadProject(blog.root);
  delete config.commands.render;
  await writeFile(file, JSON.stringify(config));
  assert.notEqual((await loadProject(blog.root)).fingerprint, before.fingerprint);
  await openAndTrust();
  const answer = await render("가");
  assert.equal(answer.statusCode, 409);
  assert.match(answer.json<{ message: string }>().message, /업데이트/);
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

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const upload = (target: string, name: string, bytes: Buffer) => app.inject({
  method: "POST", url: `/api/images/${target}?name=${encodeURIComponent(name)}`, payload: bytes,
  headers: { host: `127.0.0.1:${port}`, cookie: `studio_${port}=secret`, origin, "content-type": "application/octet-stream" }
});

test("블로그의 스니펫, 글 정보 항목, 시리즈, 태그, 이미지를 읽는다", async () => {
  await openAndTrust();
  await writeFile(blog.file("jpa/그림 1.png"), PNG);
  const library = (await call("/api/library")).json<Library>();
  assert.deepEqual(library.snippets.map((entry) => entry.prefix), ["callout", "java"]);
  assert.equal(library.snippets[0]?.body, "> [!${1|NOTE,TIP,WARNING|}] ${2:제목}\n> ${0}");
  assert.deepEqual(library.fields.map((entry) => `${entry.name}:${entry.kind}${entry.required ? "!" : ""}`), [
    "title:text!", "description:text!", "date:date!", "updated:date", "category:text!", "tags:list", "series:text",
    "chapter:number", "cover:text", "summary:list", "testedWith:map", "draft:boolean"
  ]);
  assert.deepEqual([library.series[0]?.id, library.tags, library.images, library.warnings], ["jpa-basics", [{ name: "Spring", aliases: ["spring", "스프링"] }], ["jpa/그림 1.png"], []]);

  await until(() => events.some((event) => event.type === "library"));
  await rm(path.join(blog.root, ".astro/blog.schema.json"));
  await writeFile(path.join(blog.root, "src/data/tags.json"), "[");
  const broken = (await call("/api/library")).json<Library>();
  assert.deepEqual([broken.fields, broken.tags, broken.snippets.length, broken.warnings], [[], [], 2, ["src/data/tags.json을 읽지 못했습니다."]]);
});

test("새 글은 블로그의 명령으로 만들고 거절 이유를 전한다", async () => {
  await openAndTrust();
  const create = (target: string, category = "") => call("/api/posts", { method: "POST", body: { path: target, title: "새 \"글\" & 제목", category } });
  assert.deepEqual((await create("spring/new-post", "Spring")).json(), { path: "spring/new-post.md" });
  assert.match(await readFile(blog.file("spring/new-post.md"), "utf8"), /^---\ntitle: "새 \\"글\\" & 제목"\n[\s\S]*category: "Spring"/);
  const again = await create("spring/new-post");
  assert.equal(again.statusCode, 422);
  assert.match(again.json<{ message: string }>().message, /이미 있는 파일/);
  assert.equal((await create("../밖")).statusCode, 422);
  await writeFile(path.join(blog.root, "new.mjs"), "console.log('done')");
  assert.equal((await create("spring/other")).statusCode, 502);
});

test("이미지는 글 옆에 저장하고 있는 파일을 덮어쓰지 않는다", async () => {
  await openAndTrust();
  assert.deepEqual((await upload("jpa/one.md", "one-배경", PNG)).json(), { name: "one-배경.png" });
  assert.deepEqual(await readFile(blog.file("jpa/one-배경.png")), PNG);
  assert.equal((await upload("jpa/one.md", "ONE-배경", PNG)).statusCode, 409);
  for (const name of ["../a", "a/b", "a\\b", ".a", "a.", "a.png", "con", "a:b", "a b", ""]) {
    assert.equal((await upload("jpa/one.md", name, PNG)).statusCode, 400, name);
  }
  assert.equal((await upload("jpa/one.md", "a", Buffer.from("<html>not an image</html>"))).statusCode, 415);
  assert.deepEqual((await upload("jpa/one.md", "a", Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>'))).json(), { name: "a.svg" });
  assert.equal((await upload("..%2F..%2Fjpa/one.md", "a", PNG)).statusCode, 400);
  assert.equal((await upload("jpa/none.md", "a", PNG)).statusCode, 404);
  const large = await upload("jpa/one.md", "large", Buffer.concat([PNG, Buffer.alloc(26 * 1024 * 1024)]));
  assert.equal(large.statusCode, 413);
  assert.match(large.json<{ message: string }>().message, /25MB/);
});

test("시리즈를 추가해도 기존 내용은 그대로다", async () => {
  await openAndTrust();
  const file = path.join(blog.root, "src/data/series.json");
  const before = (await readFile(file, "utf8")).replaceAll("\n", "\r\n");
  await writeFile(file, before);
  const add = (id: string, title = "운영 기록") => call("/api/series", { method: "POST", body: { id, title, description: "설명" } });
  assert.equal((await add("ops-운영")).statusCode, 200);
  const after = await readFile(file, "utf8");
  assert.ok(after.startsWith(before.slice(0, before.lastIndexOf("\r\n]"))));
  assert.ok(!/(?<!\r)\n/.test(after));
  assert.deepEqual((JSON.parse(after) as object[])[1], { id: "ops-운영", title: "운영 기록", description: "설명", order: 20, status: "ongoing", featured: false });
  assert.equal((await add("ops-운영")).statusCode, 409);
  for (const id of ["Bad", "a b", "-a", ""]) assert.equal((await add(id)).statusCode, 422, id);
  assert.equal((await add("ok", " ")).statusCode, 422);
  assert.equal(await readFile(file, "utf8"), after);
});
