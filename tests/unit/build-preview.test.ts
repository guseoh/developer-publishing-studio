import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openBuildPreview } from "../../src/server/build-preview.ts";
import { launchPreview } from "../fixtures/preview.ts";

test("빌드 미리보기는 인증된 로컬 정적 파일만 읽을 수 있다", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "studio-preview-test-"));
  const root = path.join(dir, "dist");
  await mkdir(path.join(root, "blog", "test"), { recursive: true });
  await writeFile(path.join(root, "blog", "test", "index.html"), "<h1>isolated draft</h1>");
  await writeFile(path.join(root, "theme.css"), "body { color: red }");
  await writeFile(path.join(root, "source.md"), "not a public asset");
  await mkdir(path.join(dir, "outside"));
  await writeFile(path.join(dir, "outside", "secret.txt"), "not public");
  await t.test("외부 디렉터리 연결은 읽지 않는다", async (nested) => {
    try {
      await symlink(path.join(dir, "outside"), path.join(root, "linked"), "junction");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
      nested.skip("이 환경은 junction 생성 권한을 제한합니다.");
      return;
    }
    const linked = await openBuildPreview(root, "/blog/test/");
    try {
      const { cookie } = await launchPreview(linked.url);
      assert.equal((await fetch(new URL("/linked/secret.txt", linked.url), { headers: { cookie } })).status, 404);
    } finally {
      await linked.close();
    }
  });
  const preview = await openBuildPreview(root, "/blog/test/");
  const origin = new URL(preview.url).origin;
  const article = origin + "/blog/test/";
  try {
    assert.equal(new URL(preview.url).hostname, "127.0.0.1");
    assert.equal((await fetch(article)).status, 401);
    assert.equal((await fetch(origin + "/__studio_preview/wrong")).status, 401);
    assert.equal((await fetch(preview.url, { headers: { "sec-fetch-mode": "cors" } })).status, 403);
    const launch = await launchPreview(preview.url);
    assert.equal(launch.status, 200);
    assert.match(launch.body, /location\.replace\("\/blog\/test\/"\)/);
    assert.match(launch.setCookie, /HttpOnly; SameSite=Strict/);
    const cookie = launch.cookie;
    assert.match(cookie, /^studio_preview_\d+=/);
    const headers = { cookie };
    const page = await fetch(article, { headers });
    assert.equal(page.status, 200);
    assert.equal(await page.text(), "<h1>isolated draft</h1>");
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.equal(page.headers.get("referrer-policy"), "no-referrer");
    assert.match(page.headers.get("content-security-policy")!, /connect-src 'self';/);
    assert.match(page.headers.get("content-security-policy")!, /frame-src 'none'/);
    assert.match((await fetch(origin + "/theme.css", { headers })).headers.get("content-type")!, /^text\/css/);
    assert.equal((await fetch(article, { method: "HEAD", headers })).status, 200);
    assert.equal((await fetch(article, { method: "POST", headers })).status, 405);
    assert.equal((await fetch(article, { headers: { ...headers, origin: "https://evil.example" } })).status, 403);
    assert.equal((await fetch(article, { headers: { ...headers, "sec-fetch-site": "same-site" } })).status, 403);
    assert.equal((await fetch(article, { headers: { ...headers, "sec-fetch-site": "cross-site" } })).status, 403);
    const rebinding = await new Promise<number>((resolve, reject) => {
      get(article, { headers: { ...headers, host: "evil.example" } }, (response) => {
        response.resume();
        resolve(response.statusCode!);
      }).on("error", reject);
    });
    assert.equal(rebinding, 403);
    for (const url of ["/%2e%2e%2foutside/secret.txt", "/linked/secret.txt", "/source.md", "/api/state", "/%5coutside/secret.txt"]) {
      assert.equal((await fetch(origin + url, { headers })).status, 404, url);
    }
  } finally {
    await preview.close();
    await rm(dir, { recursive: true, force: true });
  }
  await assert.rejects(fetch(article));
});

test("빌드에 대상 글이 없으면 미리보기를 시작하지 않는다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "studio-preview-missing-"));
  try {
    await assert.rejects(openBuildPreview(dir, "/blog/no-post/"), /페이지를 찾을 수 없습니다/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
