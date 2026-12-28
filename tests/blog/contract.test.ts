// Runs against a real checkout of the blog: BLOG_DIR=../guseoh.github.io npm run test:blog
// The checkout is only read. Files are changed in a temporary copy of its posts.
import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { snippet } from "@codemirror/autocomplete";
import { EditorState, type Transaction } from "@codemirror/state";
import { parseCheckOutput } from "../../src/server/checks.ts";
import { PostStore } from "../../src/server/posts.ts";
import { Images } from "../../src/server/images.ts";
import { GitHub } from "../../src/server/github.ts";
import { Renderer } from "../../src/server/renderer.ts";
import { loadProject, runCommand } from "../../src/server/project.ts";
import { Publisher } from "../../src/server/publish.ts";
import { createPost, readLibrary } from "../../src/server/library.ts";
import { SnapshotStore } from "../../src/server/snapshots.ts";
import { fits, readInfo, setField } from "../../src/shared/frontmatter.ts";
import { toTemplate } from "../../src/web/snippets.ts";
import { until } from "../fixtures/blog.ts";
import { createRemote } from "../fixtures/github.ts";
import { launchPreview } from "../fixtures/preview.ts";

const project = await loadProject(process.env.BLOG_DIR ?? "../guseoh.github.io");
const temporary = await realpath(await mkdtemp(path.join(tmpdir(), "studio-blog-")));
const content = path.join(temporary, "posts");
await cp(project.contentDir, content, { recursive: true });
const posts = new PostStore(content, new SnapshotStore(path.join(temporary, "data"), content));
const list = await posts.list();
after(() => rm(temporary, { recursive: true, force: true }));

const bytes = (post: string) => readFile(path.join(content, post));

test("모든 글을 열고 그대로 저장하면 바이트가 같다", async () => {
  assert.ok(list.length > 0);
  for (const { path: post } of list) {
    const before = await bytes(post);
    const opened = await posts.read(post);
    await posts.save(post, opened.source, opened.hash);
    assert.deepEqual(await bytes(post), before, post);
  }
});

test("모든 글에서 한 줄을 고치면 그 줄만 바뀐다", async () => {
  for (const { path: post } of list) {
    const before = (await bytes(post)).toString("utf8");
    const opened = await posts.read(post);
    const lines = opened.source.split("\n");
    const middle = Math.floor(lines.length / 2);
    lines[middle] += " 고침";
    await posts.save(post, lines.join("\n"), opened.hash);
    const pieces = before.split(/(\r\n|\n|\r)/);
    pieces[middle * 2] += " 고침";
    assert.equal((await bytes(post)).toString("utf8"), pieces.join(""), post);
  }
});

test("check 명령이 모든 글의 주소와 문제를 돌려준다", async () => {
  const result = await runCommand(project, "check");
  assert.equal(result.code, 0, result.stderr);
  const { urls, issues } = parseCheckOutput(result.stdout, project.contentPrefix);
  assert.deepEqual(Object.keys(urls).sort(), list.map((post) => post.path).sort());
  assert.deepEqual(issues.filter((issue) => issue.severity === "block"), []);
});

test("format 명령은 이미 정리된 글을 바꾸지 않는다", async () => {
  for (const { path: post } of list) {
    const source = (await readFile(path.join(project.contentDir, post), "utf8")).replace(/\r\n?/g, "\n");
    assert.equal((await runCommand(project, "format", [], source)).stdout, source, post);
  }
});

test("블로그의 스니펫을 모두 쓸 수 있다", async () => {
  const { snippets, warnings } = await readLibrary(project);
  assert.ok(snippets.length > 0);
  assert.deepEqual(snippets.filter((entry) => !toTemplate(entry.body)).map((entry) => entry.name), []);
  assert.deepEqual(warnings, []);

  // The same text VS Code inserts: first choice, default value, today's date.
  const pad = (value: number) => String(value).padStart(2, "0");
  const now = new Date();
  for (const { name, body } of snippets) {
    const expected = body
      .replace("${CURRENT_YEAR}", String(now.getFullYear())).replace("${CURRENT_MONTH}", pad(now.getMonth() + 1)).replace("${CURRENT_DATE}", pad(now.getDate()))
      .replace(/\$\{\d+\|([^,|]*)[^|]*\|\}/g, "$1").replace(/\$\{\d+:([^}]*)\}/g, "$1").replace(/\$\{\d+\}/g, "");
    let state = EditorState.create();
    const view = { get state() { return state; }, dispatch: (transaction: Transaction) => { state = transaction.state; } };
    snippet(toTemplate(body, now)!.text)(view as never, null, 0, 0);
    assert.equal(state.doc.toString(), expected, name);
  }
});

test("글 정보의 어떤 항목을 고쳐도 다른 줄은 그대로다", async () => {
  for (const { path: post } of list) {
    const { source } = await posts.read(post);
    const { values, locked } = readInfo(source);
    assert.equal(locked, undefined, post);
    for (const [key, value] of Object.entries(values)) {
      assert.equal(setField(source, key, value as never, { date: fits(value, "date") && typeof value === "string" }), source, `${post} ${key}`);
      if (typeof value !== "string" || fits(value, "date")) continue;
      const before = source.split("\n");
      const after = setField(source, key, `${value} 고침`).split("\n");
      assert.equal(after.length, before.length, `${post} ${key}`);
      assert.deepEqual(after.filter((line, index) => line !== before[index]).length, 1, `${post} ${key}`);
    }
    const tags = values.tags as string[];
    const added = setField(source, "tags", [...tags, "새 태그"]);
    assert.deepEqual(added.split("\n").filter((line) => !source.split("\n").includes(line)).map((line) => line.trim()), ["- 새 태그"], post);
    assert.equal(setField(added, "tags", tags), source, post);
  }
});

test("모든 글을 블로그의 플러그인으로 그리고, 글 정보 항목을 읽는다", { skip: project.render ? false : "블로그에 render 명령이 없습니다." }, async () => {
  const renderer = new Renderer(project);
  try {
    for (const { path: post } of list) {
      const source = await readFile(path.join(project.contentDir, post), "utf8");
      const html = await renderer.render(post, source);
      const lines = source.split("\n");
      const marks = [...html.matchAll(/<!--line:(\d+)-->\n<h2/g)].map((match) => lines[Number(match[1]) - 1]);
      assert.deepEqual(marks.filter((line) => !/^ {0,3}##? /.test(line ?? "")), [], post);
      assert.doesNotMatch(html, /__ASTRO_IMAGE_/, post);
    }
    // The command also has Astro write the schema that the form depends on.
    const { fields } = await until(async () => {
      const library = await readLibrary(project);
      return library.fields.length ? library : null;
    }, "글 정보 항목이 준비되지 않았습니다.", 30_000);
    for (const name of ["title:text", "description:text", "date:date", "category:text", "tags:list", "series:text", "chapter:number", "testedWith:map", "draft:boolean"]) {
      assert.ok(fields.some((field) => `${field.name}:${field.kind}` === name), name);
    }
  } finally {
    renderer.close();
  }
});

/** A copy of the blog that can be changed, with the installed packages of the original. */
async function copyBlog(name: string): Promise<{ root: string; content: string; data: string }> {
  const base = path.join(temporary, name);
  const root = path.join(base, "blog");
  const skipped = new Set([".git", "node_modules", "dist", ".astro"]);
  await cp(project.root, root, { recursive: true, filter: (source) => !skipped.has(path.relative(project.root, source)) });
  await symlink(path.join(project.root, "node_modules"), path.join(root, "node_modules"), "junction");
  return { root, content: path.join(root, path.relative(project.root, project.contentDir)), data: path.join(base, "data") };
}

test("모든 이미지의 이름을 바꿔도 블로그의 검사 결과가 같다", async () => {
  const blog = await copyBlog("rename");
  const copy = await loadProject(blog.root);
  const store = new PostStore(copy.contentDir, new SnapshotStore(blog.data, copy.root));
  const images = new Images(copy, store, blog.data);
  const check = async () => {
    const result = await runCommand(copy, "check");
    assert.equal(result.code, 0, result.stderr);
    return parseCheckOutput(result.stdout, copy.contentPrefix).issues;
  };
  const issues = await check();
  const before = (await images.list()).images;
  assert.ok(before.some((image) => image.uses.length > 0));
  const changed = new Set<string>();
  const names = new Map<string, string>();
  for (const [index, image] of before.entries()) {
    const plan = await images.plan(image.path, `새-이름-${index}`);
    assert.deepEqual(plan.posts.map((post) => post.path).sort(), [...new Set(image.uses.map((use) => use.post))].sort(), image.path);
    await images.rename(image.path, `새-이름-${index}`, Object.fromEntries(plan.posts.map((post) => [post.path, post.hash])));
    plan.posts.forEach((post) => changed.add(post.path));
    names.set(plan.to, image.path);
  }
  const after = (await images.list()).images.map((image) => ({ ...image, path: names.get(image.path)! }));
  assert.deepEqual(after.sort((a, b) => a.path.localeCompare(b.path, "ko")), before);
  // Also finds images that a post names but that are not there.
  assert.deepEqual(await check(), issues);
  await Promise.all([...changed].map(async (post) => {
    const { source } = await store.read(post);
    assert.equal((await runCommand(copy, "format", [], source)).stdout, source, post);
  }));
});

const countPackages = async () => (await readdir(path.join(project.root, "node_modules"))).filter((name) => !name.startsWith(".")).length;

test("새 글을 실제 검사와 빌드를 거쳐 발행한다", async () => {
  const remote = await createRemote(async (deployMeta) => {
    const { root, content: folder, data } = await copyBlog("publish");
    const config = path.join(root, "studio.config.json");
    await writeFile(config, JSON.stringify({ ...JSON.parse(await readFile(config, "utf8")) as object, deployMeta }));
    return { root, content: folder, data, file: (name) => path.join(folder, name), remove: async () => undefined };
  });
  const copy = await loadProject(remote.blog.root);
  const store = new PostStore(copy.contentDir, new SnapshotStore(remote.blog.data, copy.root));
  const publisher = new Publisher(copy, store, remote.blog.data, () => undefined, { poll: 50, github: (name) => new GitHub(name, remote.execute) });
  const settles = () => until(() => {
    const run = publisher.runs[0];
    return run && run.state !== "running" ? run : null;
  }, "발행이 멈췄습니다.", 150_000);
  try {
    // The build keeps its caches in folders that start with a dot.
    const packages = await countPackages();
    const created = await createPost(copy, { path: "jpa/studio-publish", title: "발행 확인", category: "JPA" });
    const file = remote.blog.file(created.path);
    const draft = (await readFile(file, "utf8")).replace(/^description:.*$/m, 'description: "발행을 확인하는 글"').replace(/^tags:.*(?:\r?\n +- .*)*$/m, "tags: [EntityManager]").replace(/(\n---\r?\n)[\s\S]*$/, "$1\n## 확인\n\n본문입니다.\n");
    await writeFile(file, `${draft}\n[[없는 글]]\n`);
    await publisher.prepare(created.path);
    const stopped = await settles();
    assert.deepEqual([stopped.state, stopped.step], ["failed", "check"], stopped.message);
    const line = (await store.read(created.path)).source.split("\n").indexOf("[[없는 글]]") + 1;
    assert.ok(stopped.issues?.some((issue) => issue.line === line), JSON.stringify(stopped.issues));

    await writeFile(file, draft);
    await publisher.prepare(created.path);
    const run = await settles();
    assert.equal(run.state, "review", `${run.message}\n${run.log ?? ""}${JSON.stringify(run.issues)}`);
    const preview = run.preview!;
    const { cookie } = await launchPreview(preview.url);
    const article = new URL("/blog/jpa/studio-publish/", preview.url);
    const page = await fetch(article, { headers: { cookie } });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /발행 확인/);
    assert.match(html, /본문입니다/);
    assert.match(html, /<link[^>]+stylesheet/);
    assert.equal((await fetch(article)).status, 401);
    assert.equal(remote.state().pulls.length, 0);
    await publisher.approve(run.id, run.commitMessage, run.preview!.id);
    await assert.rejects(fetch(article));
    const done = await settles();
    assert.equal(done.state, "done", done.message);
    assert.deepEqual(done.notes, []);
    assert.match(done.url ?? "", /\/blog\/jpa\/studio-publish\/$/);
    assert.doesNotMatch(await readFile(file, "utf8"), /draft/);
    assert.equal(remote.git("status", "--short"), "");
    assert.equal(await countPackages(), packages);
  } finally {
    await publisher.close();
    await remote.remove();
  }
});
