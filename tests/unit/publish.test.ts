import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { PublishRun } from "../../src/shared/types.ts";
import { GitHub } from "../../src/server/github.ts";
import { postDefinitions } from "../../src/server/library.ts";
import { Links } from "../../src/server/links.ts";
import { loadProject } from "../../src/server/project.ts";
import { PostStore } from "../../src/server/posts.ts";
import { Publisher } from "../../src/server/publish.ts";
import { SnapshotStore } from "../../src/server/snapshots.ts";
import { post, until } from "../fixtures/blog.ts";
import { createRemote, type Remote } from "../fixtures/github.ts";
import { launchPreview } from "../fixtures/preview.ts";

const DRAFT = "draft: true\n";
const FILE = "src/content/blog/jpa/new.md";
let remote: Remote;
let publisher: Publisher;
const extra: Publisher[] = [];

async function createPublisher(previewLifetime?: number): Promise<Publisher> {
  const project = await loadProject(remote.blog.root);
  const posts = new PostStore(project.contentDir, new SnapshotStore(remote.blog.data, project.root));
  const created = new Publisher(project, posts, remote.blog.data, () => undefined, { poll: 20, github: (name) => new GitHub(name, remote.execute), previewLifetime });
  await created.start();
  return created;
}
beforeEach(async () => {
  remote = await createRemote({ "jpa/one.md": post("하나", "본문\n\n![그림](one.png)"), "jpa/one.png": "one", "jpa/other.md": post("다른 글") });
  await writeFile(remote.blog.file("jpa/new.md"), post("새 글", "본문\n\n![그림](new.png)", DRAFT));
  await writeFile(remote.blog.file("jpa/new.png"), "new");
  await writeFile(remote.blog.file("jpa/unrelated.png"), "unrelated");
  publisher = await createPublisher();
});
afterEach(async () => {
  await Promise.all([publisher, ...extra.splice(0)].map((entry) => entry.close()));
  await remote.remove();
});

const reaches = (state: PublishRun["state"], step?: PublishRun["step"], of = publisher) => until(() => {
  const run = of.runs[0];
  if (run?.state === "failed" && state !== "failed") throw new Error(`${run.step}: ${run.message}\n${run.log ?? ""}`);
  return run?.state === state && (!step || run.step === step) ? run : null;
}, `${state} 상태가 되지 않았습니다.`, process.platform === "win32" ? 30_000 : 15_000);
const review = async (name = "jpa/new.md") => {
  await publisher.prepare(name);
  return reaches("review");
};
const local = (name: string) => readFile(remote.blog.file(name), "utf8");
/** Checkouts that were not removed. The record itself may be in the middle of a save. */
const leftovers = async () => (await readdir(path.join(remote.blog.data, "publish"), { recursive: true })).filter((name) => !/^\w{16}$|runs\.json(\.\w+\.studio-tmp)?$/.test(name));

test("태그 별칭으로 참조한 항목만 추가하고 기존 항목 변경과 별칭 중복은 막는다", () => {
  const base = JSON.stringify([{ slug: "spring", name: "Spring" }]);
  const select = (entries: unknown[]) => postDefinitions("tags.json", "tags", ["Cloud API"], base, JSON.stringify(entries));
  const cloud = { slug: "cloud", aliases: ["cloud-api"] };
  const result = select([...JSON.parse(base), cloud, { slug: "other" }]);
  assert.deepEqual(JSON.parse(result.content), [...JSON.parse(base), cloud]);
  assert.deepEqual(result.excluded, ["other"]);
  assert.throws(() => select([...JSON.parse(base), cloud, { slug: "cloud-api" }]), /겹칩니다/);
  assert.throws(() => select([...JSON.parse(base), { ...cloud, aliases: ["cloud-api", "spring"] }]), /겹칩니다/);
  assert.throws(() => select([{ slug: "spring", aliases: ["cloud-api"] }]), /수정되거나 삭제/);
});

test("공용 파일에서 글이 참조한 새 항목만 발행하고 로컬 수정은 보존한다", async () => {
  const series = path.join(remote.blog.root, "src/data/series.json");
  const tags = path.join(remote.blog.root, "src/data/tags.json");
  const definitions = [{ id: "other" }, { id: "needed" }];
  const localSeries = JSON.stringify([...JSON.parse(await readFile(series, "utf8")), ...definitions]);
  await writeFile(series, localSeries);
  await writeFile(tags, JSON.stringify([...JSON.parse(await readFile(tags, "utf8")), { slug: "other", name: "Other" }]));
  await writeFile(remote.blog.file("jpa/new.md"), post("새 글", "본문", DRAFT + "series: needed\nchapter: 1\n"));
  const run = await review();
  assert.deepEqual(run.files.map(file => file.path), [FILE, "src/data/series.json"]);
  assert.match(run.notes.join(" "), /제외한 항목.*other/);
  await publisher.approve(run.id, run.commitMessage, run.preview!.id);
  await reaches("done");
  const published = JSON.parse(remote.origin("show", "main:src/data/series.json"));
  assert.deepEqual(published.map((entry: { id: string }) => entry.id), ["jpa-basics", "needed"]);
  assert.equal(await readFile(series, "utf8"), localSeries);
  assert.doesNotMatch(remote.origin("show", "main:src/data/tags.json"), /other/);
});

test("공개 글의 저장 및 커밋과 원격 전용 변경을 구분한다", async () => {
  const state = async () => (await publisher.listPosts()).find(post => post.path === "jpa/one.md")?.publication;
  remote.git("fetch", "origin", "main");
  assert.equal(await state(), undefined);
  await writeFile(remote.blog.file("jpa/one.md"), post("수정"));
  assert.equal(await state(), "changed");
  remote.git("commit", "-am", "로컬 수정");
  assert.equal(await state(), "changed");
  await writeFile(remote.blog.file("jpa/one.md"), post("하나", "본문\n\n![그림](one.png)"));
  remote.git("commit", "-am", "원래 내용 복원");
  remote.commit({ "src/content/blog/jpa/one.md": post("원격 수정") });
  remote.git("fetch", "origin", "main");
  assert.equal(await state(), "sync");
});

test("새 글을 PR로 발행하고 배포까지 확인한다", async () => {
  // Unrelated work in progress must survive untouched.
  await writeFile(remote.blog.file("jpa/other.md"), post("고치는 중"));
  await writeFile(path.join(remote.blog.root, "staged.txt"), "x");
  remote.git("add", "staged.txt");

  const run = await review();
  assert.deepEqual(run.files, [{ path: FILE, change: "added", reason: "발행할 글" }, { path: "src/content/blog/jpa/new.png", change: "added", reason: "본문에서 참조" }]);
  assert.equal(run.commitMessage, "post: 새 글");
  assert.equal(run.manual, undefined);
  const { before, after } = await publisher.comparison(run.id);
  assert.equal(before, "");
  assert.equal(after, post("새 글", "본문\n\n![그림](new.png)"));
  // Nothing has left this computer or changed on it yet.
  assert.match(await local("jpa/new.md"), /draft: true/);
  assert.equal(remote.origin("branch", "--list"), "* main");
  assert.ok(run.preview);
  assert.ok((await leftovers()).some((name) => name.includes(".preview")));
  assert.equal(remote.git("worktree", "list").split("\n").length, 1);
  const preview = run.preview;
  await until(async () => {
    const folder = path.join(remote.blog.data, "publish");
    const name = (await readdir(folder)).find((value) => /^\w{16}$/.test(value));
    if (!name) return false;
    const stored = await readFile(path.join(folder, name, "runs.json"), "utf8").catch(() => "");
    assert.doesNotMatch(stored, /__studio_preview|"preview"/);
    return stored.includes('"state": "review"');
  });
  const { cookie } = await launchPreview(preview.url);
  const article = new URL("/blog/jpa/new/", preview.url);
  assert.equal((await fetch(article)).status, 401);
  const html = await (await fetch(article, { headers: { cookie } })).text();
  assert.match(html, /새 글/);
  assert.doesNotMatch(html, /draft: true/);
  assert.ok(existsSync(path.join(remote.blog.root, "node_modules/astro/package.json")), "블로그의 node_modules는 그대로여야 한다");

  await publisher.approve(run.id, "post: 새 글\n\n설명 줄", run.preview!.id);
  await assert.rejects(fetch(article));
  assert.deepEqual(await leftovers(), []);
  const done = await reaches("done");
  assert.deepEqual(done.notes, []);
  assert.match(done.url ?? "", /\/blog\/jpa\/new\/$/);
  const [pull] = remote.state().pulls;
  assert.equal(pull?.title, "post: 새 글");
  assert.match(pull?.body ?? "", /^설명 줄\n\n- 추가: `src\/content\/blog\/jpa\/new\.md`/);
  assert.equal(remote.origin("log", "-1", "--format=%s", "main"), "post: 새 글 (#1)");
  assert.deepEqual(remote.origin("diff", "--name-only", "main~1", "main").split("\n"), [FILE, "src/content/blog/jpa/new.png"]);
  assert.equal(remote.origin("branch", "--list"), "* main", "Studio가 만든 브랜치는 지운다");

  assert.doesNotMatch(await local("jpa/new.md"), /draft/);
  assert.equal(remote.git("rev-parse", "main"), remote.origin("rev-parse", "main"), "로컬 main을 맞춘다");
  assert.deepEqual(remote.git("-c", "core.quotepath=false", "status", "--short").split("\n").map((line) => line.trim()).sort(), ["?? src/content/blog/jpa/unrelated.png", "A  staged.txt", "M src/content/blog/jpa/other.md"].sort());
});

test("발행을 막는 문제가 있으면 아무것도 바꾸지 않고 멈춘다", async () => {
  const source = post("새 글", "[[없는 글]]", DRAFT);
  await writeFile(remote.blog.file("jpa/new.md"), source);
  await publisher.prepare("jpa/new.md");
  const failed = await reaches("failed");
  assert.equal(failed.step, "check");
  assert.deepEqual(failed.issues?.map((issue) => [issue.file, issue.rule]), [["jpa/new.md", "wikilink"]]);
  assert.deepEqual(failed.retry, ["prepare"]);
  assert.equal(await local("jpa/new.md"), source);

  await writeFile(remote.blog.file("jpa/new.md"), post("새 글", "빌드 실패", DRAFT));
  await publisher.prepare("jpa/new.md");
  const broken = await until(() => publisher.runs[0]?.step === "build" && publisher.runs[0].state === "failed" ? publisher.runs[0] : null);
  assert.match(broken.log ?? "", /이미지를 처리하지 못했습니다/);
  assert.equal(publisher.runs.length, 1);
  assert.deepEqual(await leftovers(), []);
  await publisher.close();
  const restarted = await createPublisher();
  extra.push(restarted);
  assert.equal(restarted.runs[0]?.state, "failed");
  assert.equal(restarted.runs[0]?.step, "build");
});

test("확인한 뒤 글을 고치면 다시 확인하게 한다", async () => {
  const run = await review();
  await writeFile(remote.blog.file("jpa/new.md"), post("새 글", "더 씀", DRAFT));
  const result = await publisher.approve(run.id, "post: 새 글", run.preview!.id);
  assert.equal(result.state, "failed");
  assert.match(result.message ?? "", /확인한 뒤에 파일이 바뀌었습니다/);
  assert.equal(remote.origin("branch", "--list"), "* main");
  assert.deepEqual(await leftovers(), []);
});

test("글을 다시 확인하면 이전 미리보기와 승인 식별자는 사용할 수 없다", async () => {
  const first = (await review()).preview!;
  await writeFile(remote.blog.file("jpa/new.md"), post("새 글", "변경된 확인 대상", DRAFT));
  const again = await review();
  assert.notEqual(again.preview!.id, first.id);
  assert.notEqual(again.preview!.tree, first.tree);
  await assert.rejects(fetch(first.url));
  await assert.rejects(publisher.approve(again.id, again.commitMessage, first.id), /확인 대상이 바뀌었거나 만료/);
  assert.equal(remote.origin("branch", "--list"), "* main");
  const second = again.preview!;
  await publisher.cancel(again.id);
  await assert.rejects(fetch(second.url));
  assert.deepEqual(await leftovers(), []);
});

test("기준 브랜치가 승인 전 또는 CI 중에 바뀌면 같은 tree를 다시 확인해야 한다", async () => {
  const first = await review();
  remote.commit({ "unrelated.txt": "remote change" });
  const stale = await publisher.approve(first.id, first.commitMessage, first.preview!.id);
  assert.equal(stale.state, "failed");
  assert.match(stale.message!, /기준 브랜치가 바뀌었습니다/);
  assert.equal(remote.state().pulls.length, 0);
  const again = await review();
  remote.change({ check: "pending" });
  await publisher.approve(again.id, again.commitMessage, again.preview!.id);
  await reaches("running", "validate");
  await until(() => remote.calls().includes("check-runs"));
  remote.commit({ "another.txt": "new base" });
  remote.change({ check: "success" });
  const failed = await reaches("failed", "merge");
  assert.match(failed.message!, /기준 브랜치가 바뀌었습니다/);
  assert.deepEqual(failed.retry, ["prepare"]);
  assert.equal(remote.state().pulls[0]?.merged, false);
  assert.deepEqual(await leftovers(), []);
});

test("빌드 결과에 발행 페이지가 없으면 미리보기나 승인을 허용하지 않는다", async () => {
  await writeFile(remote.blog.file("jpa/new.md"), post("새 글", "미리보기 빌드 누락", DRAFT));
  await publisher.prepare("jpa/new.md");
  const failed = await reaches("failed", "build");
  assert.match(failed.message!, /페이지를 찾을 수 없습니다/);
  assert.equal(failed.preview, undefined);
  assert.deepEqual(await leftovers(), []);
});

test("검토 시간이 만료되면 서버, 산출물 및 승인 대상이 모두 사라진다", async () => {
  await publisher.close();
  publisher = await createPublisher(500);
  const run = await review();
  const preview = run.preview!;
  const failed = await reaches("failed", "build");
  assert.match(failed.message!, /미리보기가 만료/);
  await until(async () => (await leftovers()).length === 0);
  await assert.rejects(fetch(preview.url));
  await assert.rejects(publisher.approve(run.id, run.commitMessage, preview.id));
  assert.equal(remote.state().pulls.length, 0);
});

test("리뷰 중 Studio를 종료하면 미리보기 서버와 빌드가 제거되고 다시 승인하지 않는다", async () => {
  const run = await review();
  const preview = run.preview!;
  await publisher.close();
  await assert.rejects(fetch(preview.url));
  assert.deepEqual(await leftovers(), []);
  const next = await createPublisher();
  extra.push(next);
  assert.deepEqual(next.runs, []);
  assert.equal(remote.state().pulls.length, 0);
});

test("기존 PR 재검토의 승인 확인 중 종료하면 이전 커밋을 다시 밀지 않는다", async () => {
  remote.change({ check: "failure" });
  const first = await review();
  await publisher.approve(first.id, first.commitMessage, first.preview!.id);
  await reaches("failed", "validate");
  const branch = remote.state().pulls[0]!.branch;
  const pushed = remote.origin("rev-parse", branch);
  await writeFile(remote.blog.file("jpa/new.md"), post("새 글", "수정 후 재확인", DRAFT));
  const again = await review();
  const approving = publisher.approve(again.id, again.commitMessage, again.preview!.id);
  // approve reserves the check before any await; close aborts that work.
  await publisher.close();
  await approving;
  const next = await createPublisher();
  extra.push(next);
  assert.deepEqual(next.runs[0]?.retry, ["prepare"]);
  assert.equal(next.runs[0]?.state, "failed");
  assert.equal(remote.origin("rev-parse", branch), pushed);
  assert.equal(remote.state().pulls[0]?.merged, false);
  assert.deepEqual(await leftovers(), []);
});

test("이미 발행한 글은 바뀐 파일만 올리고 쓰지 않는 이미지는 지운다", async () => {
  await writeFile(remote.blog.file("jpa/one.md"), post("하나", "고친 본문\n\n![그림](better.png)"));
  await writeFile(remote.blog.file("jpa/better.png"), "better");
  await rm(remote.blog.file("jpa/one.png"));
  const run = await review("jpa/one.md");
  assert.deepEqual(run.files.map((file) => `${file.change} ${path.posix.basename(file.path)}`).sort(), ["added better.png", "deleted one.png", "modified one.md"]);
  assert.equal(run.commitMessage, "post: 하나 수정");
  await publisher.approve(run.id, run.commitMessage, run.preview!.id);
  await reaches("done");
  assert.equal(remote.git("status", "--short", "--", "src/content/blog/jpa/one.md", "src/content/blog/jpa/one.png", "src/content/blog/jpa/better.png"), "");

  await publisher.cancel(run.id);
  await publisher.prepare("jpa/one.md");
  assert.match((await reaches("failed")).message ?? "", /발행할 내용이 없습니다/);
});

test("GitHub에서 같은 글이 바뀌었으면 덮어쓰지 않는다", async () => {
  await writeFile(remote.blog.file("jpa/one.md"), post("하나", "내 수정\n\n![그림](one.png)"));
  remote.commit({ "src/content/blog/jpa/one.md": post("하나", "다른 곳에서 수정\n\n![그림](one.png)") });
  await publisher.prepare("jpa/one.md");
  assert.match((await reaches("failed")).message ?? "", /따로 바뀌었습니다: src\/content\/blog\/jpa\/one\.md/);
});

test("로컬이 뒤처져 있어도 고치지 않은 파일은 최신 것을 남긴다", async () => {
  remote.commit({ "src/content/blog/jpa/one.png": "newer", "src/data/tags.json": "[]", "added.txt": "x" });
  await writeFile(remote.blog.file("jpa/one.md"), post("하나", "내 수정\n\n![그림](one.png)"));
  const run = await review("jpa/one.md");
  assert.deepEqual(run.files, [{ path: "src/content/blog/jpa/one.md", change: "modified", reason: "발행할 글" }]);
  await publisher.approve(run.id, run.commitMessage, run.preview!.id);
  await reaches("done");
  assert.equal(remote.origin("show", "main:src/content/blog/jpa/one.png"), "newer");
  assert.equal(await local("jpa/one.png"), "newer");
});

test("GitHub 검사에 실패하면 병합하지 않고, 고치면 같은 PR에 올린다", async () => {
  remote.change({ check: "failure" });
  const run = await review();
  const main = remote.origin("rev-parse", "main");
  await publisher.approve(run.id, run.commitMessage, run.preview!.id);
  const failed = await reaches("failed");
  assert.equal(failed.step, "validate");
  assert.match(failed.link?.url ?? "", /actions\/runs/);
  assert.match(failed.message ?? "", /실패한 단계: Run browser checks\./);
  assert.match(await local("jpa/new.md"), /draft: true/, "병합하기 전에는 초안이다");
  assert.equal(remote.origin("rev-parse", "main"), main);

  // The main branch moves on meanwhile, in a file this post does not touch.
  remote.commit({ "src/content/blog/jpa/other.md": post("다른 글", "원격") });
  await writeFile(remote.blog.file("jpa/new.md"), post("새 글", "고침\n\n![그림](new.png)"));
  const again = await review();
  assert.equal(again.pull?.number, 1);
  remote.change({ check: "success" });
  await publisher.approve(again.id, again.commitMessage, again.preview!.id);
  await reaches("done");
  assert.equal(remote.state().pulls.length, 1);
  assert.match(remote.origin("show", `main:${FILE}`), /고침/);
  assert.match(remote.origin("show", "main:src/content/blog/jpa/other.md"), /원격/);
});

test("실패한 발행은 PR을 닫고 브랜치까지 지우거나, 기록만 지운다", async () => {
  remote.change({ check: "failure" });
  const fail = async () => {
    const run = await review();
    await publisher.approve(run.id, run.commitMessage, run.preview!.id);
    return reaches("failed", "validate");
  };
  const first = await fail();
  assert.equal(first.pushed, true);
  await publisher.cancel(first.id, { closePull: true });
  assert.deepEqual(publisher.runs, []);
  assert.equal(remote.state().pulls[0]?.state, "closed");
  assert.equal(remote.origin("branch", "--list"), "* main");
  assert.match(await local("jpa/new.md"), /draft: true/);

  const second = await fail();
  await publisher.cancel(second.id);
  assert.deepEqual(publisher.runs, []);
  assert.equal(remote.state().pulls[1]?.state, "open");
  assert.match(remote.origin("branch", "--list"), /post\/new-/);
});

test("닫으려는 PR이 그 사이 바뀌었으면 지우지 않는다", async () => {
  remote.change({ check: "failure" });
  const run = await review();
  await publisher.approve(run.id, run.commitMessage, run.preview!.id);
  await reaches("failed", "validate");
  const { branch } = remote.state().pulls[0]!;
  const ours = remote.origin("rev-parse", branch);
  remote.origin("update-ref", `refs/heads/${branch}`, remote.origin("commit-tree", `${branch}^{tree}`, "-p", branch, "-m", "남의 커밋"));
  await assert.rejects(publisher.cancel(run.id, { closePull: true }), /올리지 않은 커밋/);
  assert.equal(remote.state().pulls[0]?.state, "open");
  assert.equal(publisher.runs.length, 1);

  remote.origin("update-ref", `refs/heads/${branch}`, ours);
  remote.merge(1);
  await publisher.cancel(run.id, { closePull: true });
  await reaches("done");
  assert.doesNotMatch(await local("jpa/new.md"), /draft/);
});

test("다시 시작하면 이어서 기다리고, 병합은 다시 확인받는다", async () => {
  remote.change({ check: "pending" });
  const run = await review();
  await publisher.approve(run.id, run.commitMessage, run.preview!.id);
  await reaches("running", "validate");
  await until(() => remote.calls().includes("check-runs"));
  await publisher.close();

  const next = await createPublisher();
  extra.push(next);
  assert.equal(next.runs[0]?.step, "validate");
  remote.change({ check: "success" });
  await reaches("confirm", "merge", next);
  assert.equal(remote.state().pulls[0]?.merged, false);
  next.resume(run.id);
  await reaches("done", "deploy", next);
});

test("확인 중이던 발행은 다시 시작하면 사라지고 임시 폴더도 남지 않는다", async () => {
  await writeFile(remote.blog.file("jpa/new.md"), post("새 글", "느린 빌드", DRAFT));
  const { id } = await publisher.prepare("jpa/new.md");
  await reaches("running", "build");
  await assert.rejects(publisher.prepare("jpa/other.md"), /다른 글을 확인하고 있습니다/);
  await publisher.cancel(id);
  assert.deepEqual(publisher.runs, []);
  assert.deepEqual(await leftovers(), []);

  await publisher.prepare("jpa/new.md");
  await reaches("running", "build");
  await publisher.close();
  const next = await createPublisher();
  extra.push(next);
  assert.deepEqual(next.runs, []);
  assert.deepEqual(await leftovers(), []);
  assert.ok(existsSync(path.join(remote.blog.root, "node_modules/astro/package.json")));
  assert.equal(remote.git("worktree", "list").split("\n").length, 1);
});

test("GitHub CLI를 쓸 수 없으면 브랜치를 올리고 직접 병합하기를 기다린다", async () => {
  remote.change({ login: false });
  const run = await review();
  assert.match(run.manual ?? "", /gh auth login/);
  await publisher.approve(run.id, run.commitMessage, run.preview!.id);
  const waiting = await reaches("waiting", "pull");
  assert.match(waiting.link?.url ?? "", /^https:\/\/github\.com\/test\/blog\/compare\/main\.\.\.post%2Fnew-\d{8}-\d{6}\?expand=1$/);
  const branch = remote.origin("for-each-ref", "--format=%(refname:short)", "refs/heads/post");
  remote.origin("update-ref", "refs/heads/main", `refs/heads/${branch}`);
  await reaches("done");
});

test("규칙이 병합을 거절하면 직접 병합하기를 기다린다", async () => {
  remote.change({ refuse: "Repository rule violations found" });
  const run = await review();
  await publisher.approve(run.id, run.commitMessage, run.preview!.id);
  assert.match((await reaches("waiting", "merge")).message ?? "", /Repository rule violations found/);
  remote.merge(1);
  await reaches("done");
});

test("PR을 닫거나 다른 커밋을 올리면 병합하지 않는다", async () => {
  remote.change({ check: "pending" });
  const run = await review();
  await publisher.approve(run.id, run.commitMessage, run.preview!.id);
  await until(() => remote.state().pulls[0]);
  const { pulls } = remote.state();
  const branch = pulls[0]!.branch;
  const ours = remote.origin("rev-parse", branch);
  remote.origin("update-ref", `refs/heads/${branch}`, remote.origin("commit-tree", `${branch}^{tree}`, "-p", branch, "-m", "남의 커밋"));
  assert.match((await reaches("failed")).message ?? "", /확인하지 않은 커밋/);

  remote.origin("update-ref", `refs/heads/${branch}`, ours);
  publisher.resume(run.id);
  await reaches("running", "validate");
  const value = remote.state();
  value.pulls[0]!.state = "closed";
  remote.change({ pulls: value.pulls });
  const closed = await reaches("failed");
  assert.match(closed.message ?? "", /닫혔습니다/);
  assert.equal(closed.pull, undefined);
  assert.equal(closed.pushed, undefined);
  assert.match(await local("jpa/new.md"), /draft: true/);
});

test("연결이 끊기면 기다렸다가 이어서 진행한다", async () => {
  remote.change({ check: "pending" });
  const run = await review();
  await publisher.approve(run.id, run.commitMessage, run.preview!.id);
  await until(() => remote.calls().includes("check-runs"));
  remote.change({ offline: true });
  await until(() => publisher.runs[0]?.message?.includes("다시 시도하고 있습니다"));
  remote.change({ offline: false, check: "success", deploy: false });
  await reaches("running", "deploy");
  remote.change({ deploy: true });
  assert.equal((await reaches("done")).message, undefined);
});

test("여러 글이 쓰는 이미지의 이름을 바꾸면 한 번에 발행한다", async () => {
  await publisher.close();
  await remote.remove();
  const uses = (title: string, image: string, body = "본문") => post(title, `${body}\n\n![그림](${image})`);
  remote = await createRemote({ "jpa/one.md": uses("하나", "old.png"), "jpa/two.md": uses("둘", "old.png"), "jpa/draft.md": post("초안", "![[old.png]]", DRAFT), "jpa/old.png": "picture" });
  // Renamed here in every post. The second one also has work that is not ready.
  await writeFile(remote.blog.file("jpa/one.md"), uses("하나", "flow.png"));
  await writeFile(remote.blog.file("jpa/two.md"), uses("둘", "flow.png", "쓰는 중"));
  await writeFile(remote.blog.file("jpa/draft.md"), post("초안", "![[flow.png]]", DRAFT));
  await rm(remote.blog.file("jpa/old.png"));
  await writeFile(remote.blog.file("jpa/flow.png"), "picture");
  publisher = await createPublisher();

  const run = await review("jpa/one.md");
  const content = "src/content/blog/jpa";
  assert.deepEqual(run.files.map((file) => `${file.change} ${file.path}`).sort(), [
    `added ${content}/flow.png`, `deleted ${content}/old.png`, `modified ${content}/draft.md`, `modified ${content}/one.md`, `modified ${content}/two.md`
  ]);
  assert.match(run.notes[0] ?? "", /다른 글 2개의 이미지 주소도 함께/);
  await publisher.approve(run.id, "post: 하나 수정", run.preview!.id);
  await reaches("done");
  assert.equal(remote.origin("show", `main:${content}/two.md`), uses("둘", "flow.png").trim());
  assert.equal(remote.origin("show", `main:${content}/draft.md`), post("초안", "![[flow.png]]", DRAFT).trim());
  assert.equal(await local("jpa/two.md"), uses("둘", "flow.png", "쓰는 중"));

  await publisher.cancel(run.id);
  const next = await review("jpa/two.md");
  assert.deepEqual(next.files, [{ path: `${content}/two.md`, change: "modified", reason: "발행할 글" }]);
});

test("지운 이미지를 발행된 다른 글이 아직 쓰면 GitHub에는 남긴다", async () => {
  await writeFile(remote.blog.file("jpa/other.md"), post("다른 글", "![그림](one.png)"));
  remote.git("add", "."); remote.git("commit", "-qm", "x"); remote.git("push", "-q", "origin", "HEAD:main");
  await writeFile(remote.blog.file("jpa/one.md"), post("하나", "그림을 뺐다"));
  await rm(remote.blog.file("jpa/one.png"));
  const run = await review("jpa/one.md");
  assert.deepEqual(run.files, [{ path: "src/content/blog/jpa/one.md", change: "modified", reason: "발행할 글" }]);
  assert.deepEqual(run.notes, []);
});

test("없는 페이지로 가는 외부 링크는 발행을 막고, 확인할 수 없는 링크는 알리기만 한다", async () => {
  await publisher.close();
  const project = await loadProject(remote.blog.root);
  const posts = new PostStore(project.contentDir, new SnapshotStore(remote.blog.data, project.root));
  const answers: Record<string, number> = { "https://gone.dev/a": 404, "https://closed.dev/": 403, "https://fine.dev/": 200 };
  const links = new Links(project, posts, remote.blog.data, { fetch: async (url) => new Response(null, { status: answers[String(url)]! }) });
  publisher = new Publisher(project, posts, remote.blog.data, () => undefined, { poll: 20, github: (name) => new GitHub(name, remote.execute), links });
  await writeFile(remote.blog.file("jpa/new.md"), post("새 글", "[a](https://gone.dev/a) [b](https://closed.dev) [c](https://fine.dev)", DRAFT));

  await publisher.prepare("jpa/new.md");
  const stopped = await reaches("failed");
  assert.equal(stopped.step, "check");
  // The line in the editor, where the "draft" line is still there.
  assert.deepEqual(stopped.issues, [{ file: "jpa/new.md", line: 13, rule: "external-link", severity: "block", message: "없는 페이지입니다(404): https://gone.dev/a" }]);

  await links.except("https://gone.dev/a", "곧 다시 열린다");
  const run = await review();
  assert.equal(run.notes.length, 1);
  assert.match(run.notes[0]!, /1개.*https:\/\/closed\.dev\//);
});
