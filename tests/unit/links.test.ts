import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { afterEach, beforeEach, test } from "node:test";
import { Links, toExternal } from "../../src/server/links.ts";
import { PostStore } from "../../src/server/posts.ts";
import { loadProject, type Project } from "../../src/server/project.ts";
import { SnapshotStore } from "../../src/server/snapshots.ts";
import { createBlog, type Fixture, post } from "../fixtures/blog.ts";

let blog: Fixture;
let project: Project;
let posts: PostStore;
let asked: string[];
let now: number;
let answers: Record<string, number | Error>;

const create = () => new Links(project, posts, blog.data, {
  now: () => now,
  fetch: async (url, init) => {
    asked.push(`${init?.method} ${url}`);
    const answer = answers[`${init?.method} ${url}`] ?? answers[String(url)] ?? 200;
    if (typeof answer !== "number") throw answer;
    return new Response(null, { status: answer });
  }
});
beforeEach(async () => {
  blog = await createBlog({
    "jpa/one.md": post("하나", "[a](https://a.dev/x#제목) [a](https://a.dev/x) [b](https://b.dev/) [나](http://localhost:8080/) [글](/blog/two/)"),
    "jpa/two.md": post("둘", "<https://a.dev/x> ![배지](https://c.dev/badge.svg)")
  });
  project = await loadProject(blog.root);
  posts = new PostStore(project.contentDir, new SnapshotStore(blog.data, project.root));
  [asked, now, answers] = [[], Date.parse("2026-12-28T00:00:00Z"), {}];
});
afterEach(() => blog.remove());

test("외부 주소만 확인한다", () => {
  assert.equal(toExternal("https://a.dev/x?y=1#z"), "https://a.dev/x?y=1");
  for (const target of ["/blog/x/", "#x", "x.png", "mailto:a@b.dev", "http://localhost:3000/", "http://127.0.0.1/", "http://192.168.0.1/", "http://10.0.0.1", "http://172.16.0.1/", "http://169.254.169.254/", "http://[::1]/", "https://example.com/a", "https://api.example.org/", "https://"]) assert.equal(toExternal(target), null, target);
});

test("같은 주소는 한 번만 묻고, 열린 주소는 7일 동안 다시 묻지 않는다", async () => {
  const links = create();
  assert.deepEqual((await links.list()).map(({ url, uses }) => [url, uses.length]), [["https://a.dev/x", 3], ["https://b.dev/", 1], ["https://c.dev/badge.svg", 1]]);
  answers = { "https://b.dev/": 503 };
  const result = await links.check();
  assert.deepEqual(result.map((link) => link.result?.state), ["ok", "unsure", "ok"]);
  assert.deepEqual(asked.sort(), ["GET https://b.dev/", "HEAD https://a.dev/x", "HEAD https://b.dev/", "HEAD https://c.dev/badge.svg"]);

  // Remembered on disk; only the unclear answer is asked for again.
  asked = [];
  const later = create();
  assert.equal((await later.list("jpa/one.md"))[0]?.result?.message, "열립니다");
  await later.check();
  assert.deepEqual(asked, ["HEAD https://b.dev/", "GET https://b.dev/"]);
  asked = [];
  await later.check("jpa/two.md", { again: true });
  assert.equal(asked.length, 2);
  asked = [];
  now += 8 * 24 * 60 * 60_000;
  await later.check("jpa/two.md");
  assert.equal(asked.length, 2);
});

test("없는 페이지와 확인할 수 없는 사이트를 구분한다", async () => {
  const state = async (answer: number | Error) => {
    answers = { "https://b.dev/": answer };
    return (await create().check("jpa/one.md", { again: true }))[1]?.result?.state;
  };
  for (const [answer, expected] of [[404, "broken"], [410, "broken"], [401, "unsure"], [403, "unsure"], [429, "unsure"], [500, "unsure"], [204, "ok"], [new Error("x"), "unsure"], [new DOMException("x", "TimeoutError"), "unsure"]] as const) {
    assert.equal(await state(answer), expected, String(answer));
  }
  // Some sites answer HEAD with an error although the page is there.
  answers = { "HEAD https://b.dev/": 404, "GET https://b.dev/": 200 };
  assert.equal((await create().check("jpa/one.md", { again: true }))[1]?.result?.state, "ok");
});

test("예외로 둔 주소는 이유와 함께 남고 묻지 않는다", async () => {
  await create().except("https://b.dev/", " 로그인이 필요한 페이지 ");
  const links = create();
  assert.equal((await links.check("jpa/one.md"))[1]?.exception, "로그인이 필요한 페이지");
  assert.ok(!asked.some((entry) => entry.includes("b.dev")));
  await links.except("https://b.dev/", "");
  assert.equal((await links.list("jpa/one.md"))[1]?.exception, undefined);
  await assert.rejects(links.except("http://localhost/", "x"));
});

test("글에서 지운 링크는 목록에서 사라진다", async () => {
  const links = create();
  await links.check();
  await writeFile(blog.file("jpa/one.md"), post("하나"));
  assert.deepEqual((await links.list("jpa/one.md")), []);
});
