import assert from "node:assert/strict";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { StudioError } from "../../src/server/errors.ts";
import { Images } from "../../src/server/images.ts";
import { PostStore } from "../../src/server/posts.ts";
import { loadProject } from "../../src/server/project.ts";
import { SnapshotStore } from "../../src/server/snapshots.ts";
import { createBlog, type Fixture, post } from "../fixtures/blog.ts";

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("picture")]);
let blog: Fixture;
let posts: PostStore;
let snapshots: SnapshotStore;
let images: Images;

const one = post("하나", "![그림](<old 1.png>)\n![[only.png]]");
const two = post("둘", "![[jpa/old 1.png|설명|200]]\n\n`old 1.png`").replaceAll("\n", "\r\n");
beforeEach(async () => {
  blog = await createBlog({ "jpa/one.md": one, "security/two.md": two, "jpa/three.md": post("셋"), "jpa/old 1.png": PNG, "db/only.png": PNG, "db/unused.png": PNG });
  const project = await loadProject(blog.root);
  snapshots = new SnapshotStore(blog.data, project.root);
  posts = new PostStore(project.contentDir, snapshots);
  images = new Images(project, posts, blog.data);
});
afterEach(() => blog.remove());

const read = (name: string) => readFile(blog.file(name), "utf8");
const files = async () => (await readdir(blog.content, { recursive: true })).filter((name) => name.endsWith(".png")).map((name) => name.split(path.sep).join("/")).sort();
const code = (expected: string) => (error: unknown) => error instanceof StudioError && error.code === expected;
const rename = async (image: string, name: string) => images.rename(image, name, Object.fromEntries((await images.plan(image, name)).posts.map((entry) => [entry.path, entry.hash])));

test("이미지마다 쓰는 글과 줄을 알려 준다", async () => {
  const { images: list, trash } = await images.list();
  assert.deepEqual(list.map(({ path: file, uses }) => [file, uses.map((use) => `${use.post}:${use.line}`)]), [
    ["db/only.png", ["jpa/one.md:13"]], ["db/unused.png", []], ["jpa/old 1.png", ["jpa/one.md:12", "security/two.md:12"]]
  ]);
  assert.equal(list[0]?.size, PNG.length);
  assert.deepEqual(trash, []);
  assert.equal((await images.read("db/only.png")).type, "image/png");
  await assert.rejects(images.read("../../package.json"), code("missing-image"));
  await assert.rejects(images.read("jpa/one.md"), code("missing-image"));
});

test("이름을 바꾸면 모든 글이 함께 바뀌고, 고치기 전 글은 기록에 남는다", async () => {
  const plan = await images.plan("jpa/old 1.png", "fetch-join-흐름");
  assert.equal(plan.to, "jpa/fetch-join-흐름.png");
  assert.deepEqual(plan.posts.map((entry) => entry.path).sort(), ["jpa/one.md", "security/two.md"]);
  assert.equal(await read("jpa/one.md"), one);

  await rename("jpa/old 1.png", "fetch-join-흐름");
  assert.equal(await read("jpa/one.md"), one.replace("<old 1.png>", "fetch-join-흐름.png"));
  assert.equal(await read("security/two.md"), two.replace("jpa/old 1.png|", "jpa/fetch-join-흐름.png|"));
  assert.deepEqual(await files(), ["db/only.png", "db/unused.png", "jpa/fetch-join-흐름.png"]);
  const [kept] = await snapshots.list("jpa/one.md");
  assert.equal(await snapshots.read("jpa/one.md", kept!.id), one);
});

test("쓸 수 없는 이름은 아무것도 바꾸지 않고 거절한다", async () => {
  await assert.rejects(images.plan("db/only.png", "unused"), code("exists"));
  await assert.rejects(images.plan("db/only.png", "Only"), code("exists"));
  await assert.rejects(images.plan("db/only.png", "only"), code("image-name"));
  for (const name of ["", "../x", "a/b", "a b", "a.png", "con"]) await assert.rejects(images.plan("db/only.png", name), code("image-name"), name);
  await assert.rejects(images.plan("db/none.png", "x"), code("missing-image"));
});

test("확인한 뒤에 글이 바뀌었으면 바꾸지 않는다", async () => {
  const plan = await images.plan("jpa/old 1.png", "new");
  const hashes = Object.fromEntries(plan.posts.map((entry) => [entry.path, entry.hash]));
  await writeFile(blog.file("jpa/one.md"), `${one}\n더 썼다\n`);
  await assert.rejects(images.rename("jpa/old 1.png", "new", hashes), code("changed"));
  await writeFile(blog.file("jpa/one.md"), one);
  await writeFile(blog.file("jpa/three.md"), post("셋", "![[jpa/old 1.png]]"));
  await assert.rejects(images.rename("jpa/old 1.png", "new", hashes), code("changed"));
  assert.ok((await files()).includes("jpa/old 1.png"));
  assert.ok(!(await files()).includes("jpa/new.png"));
});

test("중간에 실패하면 모두 되돌린다", async (t) => {
  const before = await files();
  const save = posts.save.bind(posts);
  t.mock.method(posts, "save", (name: string, source: string, hash: string | null, keep?: boolean) => {
    if (name === "security/two.md" && keep) return Promise.reject(new Error("디스크가 가득 찼습니다."));
    return save(name, source, hash, keep);
  });
  await assert.rejects(rename("jpa/old 1.png", "new"), /처음 상태로 되돌렸습니다. 디스크가/);
  assert.equal(await read("jpa/one.md"), one);
  assert.equal(await read("security/two.md"), two);
  assert.deepEqual(await files(), before);
});

test("되돌릴 수 없는 글이 있으면 두 이미지를 모두 남긴다", async (t) => {
  const save = posts.save.bind(posts);
  t.mock.method(posts, "save", async (name: string, source: string, hash: string | null, keep?: boolean) => {
    if (name !== "security/two.md" || !keep) return save(name, source, hash, keep);
    await writeFile(blog.file("jpa/one.md"), "다른 프로그램이 쓴 글");
    throw new Error("실패");
  });
  await assert.rejects(rename("jpa/old 1.png", "new"), /두 이미지를 모두 남겼습니다: jpa\/one\.md/);
  assert.equal(await read("jpa/one.md"), "다른 프로그램이 쓴 글");
  assert.ok((await files()).includes("jpa/old 1.png"));
  assert.ok((await files()).includes("jpa/new.png"));
});

test("쓰지 않는 이미지만 휴지통으로 옮기고 되돌릴 수 있다", async () => {
  await assert.rejects(images.discard(["db/unused.png", "db/only.png"]), code("used"));
  assert.ok((await files()).includes("db/unused.png"));
  await images.discard(["db/unused.png"]);
  assert.ok(!(await files()).includes("db/unused.png"));
  const [item] = (await images.list()).trash;
  assert.deepEqual([item?.path, item?.size], ["db/unused.png", PNG.length]);

  await writeFile(blog.file("db/unused.png"), "다른 이미지");
  await assert.rejects(images.restore(item!.id), code("exists"));
  await rm(blog.file("db/unused.png"));
  await images.restore(item!.id);
  assert.deepEqual(await readFile(blog.file("db/unused.png")), PNG);
  assert.deepEqual((await images.list()).trash, []);
  await assert.rejects(images.restore("../x"), code("missing-image"));
});

test("UTF-8이 아닌 글이 있으면 쓰지 않는 이미지라고 단정하지 않는다", async () => {
  await writeFile(blog.file("jpa/broken.md"), Buffer.from([0xff, 0xfe, 0x00]));
  await assert.rejects(images.discard(["db/unused.png"]), /jpa\/broken\.md/);
});
