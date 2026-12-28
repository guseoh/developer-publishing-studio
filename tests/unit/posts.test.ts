import assert from "node:assert/strict";
import { mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { after, before, test } from "node:test";
import { PostStore, readSummary } from "../../src/server/posts.ts";
import { SnapshotStore } from "../../src/server/snapshots.ts";
import { createBlog, type Fixture, post } from "../fixtures/blog.ts";

let blog: Fixture;
let clock = 1_800_000_000_000;
let snapshots: SnapshotStore;
let posts: PostStore;

before(async () => {
  blog = await createBlog({ "jpa/one.md": post("하나"), "jpa/crlf.md": post("CRLF").replaceAll("\n", "\r\n"), "security/two.md": post("둘", "본문", "draft: true\n") });
  snapshots = new SnapshotStore(blog.data, blog.root, () => clock);
  posts = new PostStore(blog.content, snapshots);
});
after(() => blog.remove());

test("목록은 틀 파일을 빼고 글 정보를 읽는다", async () => {
  const list = await posts.list();
  assert.deepEqual(list.map((entry) => entry.path), ["jpa/crlf.md", "jpa/one.md", "security/two.md"]);
  assert.deepEqual(list[2], { path: "security/two.md", title: "둘", category: "JPA", date: "2026-12-01", draft: true, tags: ["JPA"], infoLines: 9 });
});

test("글 정보가 깨져도 목록에 나온다", () => {
  assert.deepEqual(readSummary('---\ntitle: "제목"\ndate: 2026-01-02\ntags: [a\n---\n', "x/y.md"), { title: "제목", category: "", date: "2026-01-02", draft: false, tags: [], infoLines: 5 });
  assert.deepEqual(readSummary("---\ntags: [a, 2]\nseries: s\nchapter: 3\n---\n", "x/y.md"), { title: "y", category: "", date: "", draft: false, tags: ["a", "2"], infoLines: 5, series: "s", chapter: 3 });
  assert.equal(readSummary("본문만", "x/y.md").title, "y");
});

test("CRLF 글을 고치면 고친 줄만 바뀐다", async () => {
  const before = await readFile(blog.file("jpa/crlf.md"), "utf8");
  const opened = await posts.read("jpa/crlf.md");
  assert.ok(!opened.source.includes("\r"));
  await posts.save("jpa/crlf.md", opened.source.replace("본문입니다.", "고쳤습니다."), opened.hash);
  assert.equal(await readFile(blog.file("jpa/crlf.md"), "utf8"), before.replace("본문입니다.", "고쳤습니다."));
});

test("다른 프로그램이 바꾼 글은 덮어쓰지 않고 디스크 내용을 돌려준다", async () => {
  const opened = await posts.read("jpa/one.md");
  const outside = post("하나", "밖에서 고침");
  await writeFile(blog.file("jpa/one.md"), outside);
  await assert.rejects(posts.save("jpa/one.md", "내 내용", opened.hash), (error: { status: number; detail: { disk: { source: string } } }) => {
    assert.equal(error.status, 409);
    assert.equal(error.detail.disk.source, outside);
    return true;
  });
  assert.equal(await readFile(blog.file("jpa/one.md"), "utf8"), outside);
});

test("동시에 온 저장은 하나만 성공한다", async () => {
  const opened = await posts.read("jpa/one.md");
  const results = await Promise.allSettled(["A", "B", "C"].map((mark) => posts.save("jpa/one.md", `${opened.source}${mark}\n`, opened.hash)));
  assert.deepEqual(results.map((entry) => entry.status), ["fulfilled", "rejected", "rejected"]);
  assert.ok((await readFile(blog.file("jpa/one.md"), "utf8")).endsWith("A\n"));
});

test("덮어쓰기 전 내용은 기록에 남고 간격 안에서는 쌓이지 않는다", async () => {
  await writeFile(blog.file("jpa/log.md"), "v0\n");
  let document = await posts.read("jpa/log.md");
  for (const version of ["v1", "v2", "v3"]) document = await posts.save("jpa/log.md", `${version}\n`, document.hash);
  assert.deepEqual(await Promise.all((await snapshots.list("jpa/log.md")).map((entry) => snapshots.read("jpa/log.md", entry.id))), ["v0\n"]);
  clock += 3 * 60_000;
  document = await posts.save("jpa/log.md", "v4\n", document.hash);
  await writeFile(blog.file("jpa/log.md"), "밖\n");
  await posts.save("jpa/log.md", "v5\n", (await posts.read("jpa/log.md")).hash);
  assert.deepEqual(await Promise.all((await snapshots.list("jpa/log.md")).map((entry) => snapshots.read("jpa/log.md", entry.id))), ["밖\n", "v4\n", "v3\n", "v0\n"]);
});

test("다른 프로그램이 바꾸면 마지막으로 쓴 글을 간격과 상관없이 기록에 남긴다", async () => {
  const kept = async (post: string) => Promise.all((await snapshots.list(post)).map((entry) => snapshots.read(post, entry.id)));
  await writeFile(blog.file("jpa/outside.md"), "v0\n");
  let document = await posts.read("jpa/outside.md");
  for (const version of ["v1", "v2", "v3"]) document = await posts.save("jpa/outside.md", `${version}\n`, document.hash);
  assert.deepEqual(await posts.changed("jpa/outside.md"), { hash: document.hash, own: true });
  assert.deepEqual(await kept("jpa/outside.md"), ["v0\n"]);

  // Also while the post is not open: nothing reads it, only the change is noticed.
  await writeFile(blog.file("jpa/outside.md"), "밖\n");
  assert.equal((await posts.changed("jpa/outside.md")).own, false);
  assert.deepEqual(await kept("jpa/outside.md"), ["v3\n", "v0\n"]);

  document = await posts.read("jpa/outside.md");
  await posts.save("jpa/outside.md", "v4\n", document.hash);
  await rm(blog.file("jpa/outside.md"));
  assert.deepEqual(await posts.changed("jpa/outside.md"), { hash: null, own: false });
  assert.equal((await kept("jpa/outside.md"))[0], "v4\n");
});

test("Studio를 닫으면 마지막으로 쓴 글을 기록에 남긴다", async () => {
  const opened = await posts.read("jpa/one.md");
  await posts.save("jpa/one.md", "마지막\n", opened.hash);
  await posts.close();
  assert.equal(await snapshots.read("jpa/one.md", (await snapshots.list("jpa/one.md"))[0]!.id), "마지막\n");
});

test("기록은 글마다 50개까지만 둔다", async () => {
  for (let index = 0; index < 55; index += 1) await snapshots.add("many.md", Buffer.from(String(index)), true);
  const list = await snapshots.list("many.md");
  assert.equal(list.length, 50);
  assert.equal(await snapshots.read("many.md", list[0]?.id ?? ""), "54");
  await assert.rejects(snapshots.read("many.md", "../../settings.json"), /기록을 찾을 수 없습니다/);
});

test("삭제된 글은 확인한 경우에만 다시 만든다", async () => {
  await writeFile(blog.file("jpa/gone.md"), "x\n");
  const opened = await posts.read("jpa/gone.md");
  await rm(blog.file("jpa/gone.md"));
  await assert.rejects(posts.save("jpa/gone.md", "y\n", opened.hash), { status: 404 });
  await posts.save("jpa/gone.md", "y\n", null);
  assert.equal(await readFile(blog.file("jpa/gone.md"), "utf8"), "y\n");
  await assert.rejects(posts.save("jpa/gone.md", "z\n", null), { status: 409 });
});

test("글 폴더 밖이나 Markdown이 아닌 경로는 거절한다", async () => {
  await writeFile(path.join(blog.root, "outside.md"), "secret");
  for (const bad of ["../../../outside.md", "jpa/../../../../outside.md", "/etc/passwd", "C:/x.md", "jpa\\one.md", "_template.md", "jpa/one.txt", "", "jpa//one.md", "a\0.md"]) {
    await assert.rejects(posts.read(bad), { status: 400 }, bad);
    await assert.rejects(posts.save(bad, "x", null), { status: 400 }, bad);
  }
});

test("밖을 가리키는 심볼릭 링크로 쓰지 않는다", { skip: process.platform === "win32" }, async () => {
  const outside = path.join(blog.root, "outside");
  await mkdir(outside, { recursive: true });
  await writeFile(path.join(outside, "a.md"), "secret");
  await symlink(outside, blog.file("linked"));
  await symlink(path.join(outside, "a.md"), blog.file("link.md"));
  await assert.rejects(posts.read("linked/a.md"), { status: 400 });
  await assert.rejects(posts.read("link.md"), { status: 400 });
  await assert.rejects(posts.save("linked/new.md", "x", null), { status: 400 });
  assert.deepEqual(await readdir(outside), ["a.md"]);
});

test("임시 파일을 남기지 않는다", async () => {
  assert.deepEqual((await readdir(blog.content, { recursive: true })).filter((name) => name.includes("studio-tmp")), []);
});
