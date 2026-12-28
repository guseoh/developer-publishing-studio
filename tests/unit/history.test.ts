import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { PostHistory } from "../../src/server/history.ts";
import { PostStore } from "../../src/server/posts.ts";
import { SnapshotStore } from "../../src/server/snapshots.ts";
import { ago } from "../../src/web/ago.ts";
import { createBlog, type Fixture, post } from "../fixtures/blog.ts";

let blog: Fixture;
let history: PostHistory;
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=글쓴이", "-c", "user.email=me@example.com", ...args], { cwd: blog.root, encoding: "utf8" }).trim();
const commit = async (name: string, text: string, message: string) => {
  await mkdir(path.dirname(blog.file(name)), { recursive: true });
  await writeFile(blog.file(name), text);
  git("add", "--all");
  git("commit", "--quiet", "-m", message);
  return git("rev-parse", "HEAD");
};

beforeEach(async () => {
  blog = await createBlog();
  git("init", "--quiet", "--initial-branch=main");
  git("config", "core.autocrlf", "false");
  history = new PostHistory(blog.root, new PostStore(blog.content, new SnapshotStore(blog.data, blog.root)));
});
afterEach(() => blog.remove());

const subjects = async (name: string) => (await history.list(name)).commits.map((entry) => entry.subject);

test("이름을 바꾸기 전 커밋까지 보여 주고 그때의 내용을 읽는다", async () => {
  const first = await commit("jpa/old.md", post("하나"), "post: 첫 글 \"따옴표\"");
  await commit("jpa/other.md", post("다른 글"), "post: 다른 글");
  await mkdir(blog.file("spring"), { recursive: true });
  git("mv", "src/content/blog/jpa/old.md", "src/content/blog/spring/new.md");
  git("commit", "--quiet", "-m", "이름 변경");
  const last = await commit("spring/new.md", post("하나", "고친 본문"), "본문 수정");

  const { commits: list, shallow } = await history.list("spring/new.md");
  assert.equal(shallow, false);
  assert.deepEqual(list.map((entry) => entry.subject), ["본문 수정", "이름 변경", "post: 첫 글 \"따옴표\""]);
  assert.deepEqual(Object.keys(list[0]!), ["id", "author", "date", "subject"]);
  assert.equal(list[0]!.author, "글쓴이");
  assert.deepEqual(await history.read("spring/new.md", last), { source: post("하나", "고친 본문"), before: post("하나") });
  assert.deepEqual(await history.read("spring/new.md", first), { source: post("하나"), before: "" });
});

test("이 글의 커밋이 아니면 읽지 않는다", async () => {
  await commit("jpa/one.md", post("하나"), "하나");
  const other = await commit("jpa/two.md", post("둘"), "둘");
  for (const id of [other, "HEAD", "--output=x", ""]) await assert.rejects(history.read("jpa/one.md", id), /찾을 수 없습니다/);
  await assert.rejects(history.list("../../../studio.config.json"), /Markdown 파일만/);
});

test("저장하지 않은 내용도 줄마다 커밋을 찾는다", async () => {
  const first = await commit("jpa/one.md", post("하나", "가\n\n나"), "처음");
  const second = await commit("jpa/one.md", post("하나", "가\n\n고친 나"), "수정");
  const source = post("하나", "새 줄\n\n가\n\n고친 나");
  const { lines, commits } = await history.blame("jpa/one.md", source);
  const at = (text: string) => lines[source.split("\n").indexOf(text)];
  assert.deepEqual([at("새 줄"), at("가"), at("고친 나")], [null, first, second]);
  assert.equal(commits[second]!.subject, "수정");
  assert.equal(await readFile(blog.file("jpa/one.md"), "utf8"), post("하나", "가\n\n고친 나"));
});

test("CRLF로 커밋한 글의 줄을 바뀐 것으로 보지 않는다", async () => {
  const id = await commit("jpa/crlf.md", post("윈도우").replaceAll("\n", "\r\n"), "CRLF");
  const { lines } = await history.blame("jpa/crlf.md", post("윈도우"));
  assert.ok(lines.every((line) => line === id));
  assert.equal((await history.read("jpa/crlf.md", id)).source, post("윈도우"));

  // The usual Windows setup: LF in Git, CRLF on disk.
  const converted = await commit("jpa/auto.md", post("변환"), "LF");
  git("config", "core.autocrlf", "true");
  await writeFile(blog.file("jpa/auto.md"), post("변환").replaceAll("\n", "\r\n"));
  assert.ok((await history.blame("jpa/auto.md", post("변환"))).lines.every((line) => line === converted));
});

test("커밋한 적 없는 글은 기록이 비어 있고, 패턴처럼 생긴 이름도 그대로 읽는다", async () => {
  await commit("jpa/a.md", post("하나"), "하나");
  await commit("jpa/[a].md", post("대괄호"), "대괄호");
  await writeFile(blog.file("jpa/new.md"), post("새 글"));
  assert.deepEqual(await subjects("jpa/[a].md"), ["대괄호"]);
  assert.deepEqual(await subjects("jpa/a.md"), ["하나"]);
  assert.deepEqual(await subjects("jpa/new.md"), []);
  assert.deepEqual(await history.blame("jpa/new.md", post("새 글")), { commits: {}, lines: [] });
});

test("지웠다가 다시 만든 글은 만든 커밋에서 모두 더한 것으로 본다", async () => {
  await commit("jpa/one.md", post("하나"), "처음");
  git("rm", "--quiet", "src/content/blog/jpa/one.md");
  git("commit", "--quiet", "-m", "삭제");
  const again = await commit("jpa/one.md", post("하나"), "다시");
  assert.deepEqual(await history.read("jpa/one.md", again), { source: post("하나"), before: "" });
});

test("최근 커밋만 받은 저장소에서는 끊긴 지점의 커밋을 단정하지 않는다", async () => {
  await commit("jpa/one.md", post("하나", "가"), "처음");
  const cut = await commit("jpa/other.md", post("둘"), "관계없는 커밋");
  assert.deepEqual(Object.values((await history.blame("jpa/one.md", post("하나", "가"))).commits).map((entry) => entry.cut), [undefined]);
  const last = await commit("jpa/one.md", post("하나", "가\n\n나"), "추가");
  await writeFile(path.join(blog.root, ".git/shallow"), `${cut}\n`);
  const { commits } = await history.blame("jpa/one.md", post("하나", "가\n\n나"));
  assert.deepEqual([commits[cut]?.cut, commits[last]?.cut], [true, undefined]);
  assert.equal((await history.list("jpa/one.md")).shallow, true);
  assert.deepEqual(await history.read("jpa/one.md", cut), { source: post("하나", "가"), before: "" });
});

test("커밋이 얼마나 지났는지 읽기 쉽게 쓴다", () => {
  const now = Date.parse("2026-12-28T00:00:00Z");
  assert.deepEqual(["2026-12-27T20:00:00Z", "2026-12-25T00:00:00Z", "2026-12-10T00:00:00Z", "2026-08-20T00:00:00Z", "2024-01-01T00:00:00Z"].map((date) => ago(date, now)), ["하루 이내", "3일 전", "2주 전", "4개월 전", "2년 전"]);
});
