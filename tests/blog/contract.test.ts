// Runs against a real checkout of the blog: BLOG_DIR=../guseoh.github.io npm run test:blog
// The checkout is only read. Files are changed in a temporary copy of its posts.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import type { PreviewStatus } from "../../src/shared/types.ts";
import { parseCheckOutput } from "../../src/server/checks.ts";
import { PostStore } from "../../src/server/posts.ts";
import { Preview } from "../../src/server/preview.ts";
import { loadProject, runCommand } from "../../src/server/project.ts";
import { SnapshotStore } from "../../src/server/snapshots.ts";
import { until } from "../fixtures/blog.ts";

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

test("실제 개발 서버에서 글이 열린다", async () => {
  const states: PreviewStatus[] = [];
  const preview = new Preview(project, (status) => states.push(status));
  try {
    await preview.ensure();
    const { state, url, message } = await until(() => states.findLast((entry) => entry.state !== "starting"));
    assert.equal(state, "running", message);
    const { urls } = parseCheckOutput((await runCommand(project, "check")).stdout, project.contentPrefix);
    const post = list.find((entry) => !entry.draft);
    assert.ok(post);
    const response = await fetch(`${url}${urls[post.path]}`);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes("<article"));
  } finally {
    preview.close();
  }
});
