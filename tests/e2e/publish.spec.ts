import { readFile, writeFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, post, test } from "./studio.ts";

// Windows starts several Git and mock gh processes for each publish cycle.
const windows = process.platform === "win32";
const expect = windows ? baseExpect.configure({ timeout: 30_000 }) : baseExpect;
if (windows) test.describe.configure({ timeout: 120_000 });
test.use({ onGitHub: true });

test("초안 하나를 Studio만으로 발행한다", async ({ desk, remote }) => {
  const { page, blog, open, type } = desk;
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  remote!.change({ check: "pending" });
  await open("둘");
  await type("발행할 문장");
  // Publishing right after typing must include what was typed.
  await page.getByRole("button", { name: "발행", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: "이대로 발행할까요?" })).toBeVisible();
  await expect(sheet.getByRole("listitem")).toHaveText(["수정src/content/blog/security/two.md발행할 글"]);
  await expect(sheet.getByLabel("커밋 메시지")).toHaveValue("post: 둘 수정");
  await expect(sheet.locator(".comparison")).toContainText("발행할 문장");
  await expect(sheet.locator(".cm-deletedChunk").first()).toContainText("draft: true");
  const link = sheet.getByRole("link", { name: "실제 페이지 미리보기" });
  await expect(link).toBeVisible();
  const opened = page.waitForEvent("popup");
  await link.click();
  const preview = await opened;
  await preview.waitForURL("**/blog/security/two/");
  await expect(preview.locator("main")).toContainText("발행할 문장");
  await expect(preview.locator("main")).not.toContainText("draft: true");
  const previewAddress = preview.url();
  await preview.close();
  expect((await new AxeBuilder({ page }).include("dialog").analyze()).violations.map((violation) => violation.id)).toEqual([]);
  expect(remote!.state().pulls).toEqual([]);

  await sheet.getByLabel("커밋 메시지").fill("post: 둘째 글");
  await sheet.getByRole("button", { name: "발행하기" }).click();
  await expect(sheet.locator('[aria-current="step"]')).toContainText("GitHub 검사");
  await expect(page.request.get(previewAddress)).rejects.toThrow();
  await expect(sheet.getByRole("link", { name: "#1" })).toHaveAttribute("href", "https://github.com/test/blog/pull/1");
  expect((await new AxeBuilder({ page }).include("dialog").analyze()).violations.map((violation) => violation.id)).toEqual([]);

  // Writing goes on while GitHub is checking.
  await sheet.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByRole("button", { name: "발행 중: GitHub 검사 둘", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "둘 발행 중: GitHub 검사", exact: true })).toBeVisible();
  await expect(page.locator(".pane-head .tag-draft")).toBeVisible();

  remote!.change({ check: "success" });
  await expect(page.locator(".pane-head .tag-draft")).toHaveCount(0);
  await expect(page.getByText("다른 프로그램이 이 글을 바꿔")).toHaveCount(0);
  expect(errors).toEqual([]);
  await expect(page.getByRole("navigation", { name: "글 목록" })).toBeVisible();
  await open("하나");
  await type("다른 글");
  await page.getByRole("button", { name: "발행 완료" }).click();
  await expect(sheet.getByRole("link", { name: "글 보기" })).toHaveAttribute("href", /\/blog\/security\/two\/$/);
  await sheet.getByRole("button", { name: "확인" }).click();
  await expect(page.getByRole("button", { name: /발행 완료/ })).toHaveCount(0);
  expect(remote!.origin("log", "-1", "--format=%s", "main")).toBe("post: 둘째 글 (#1)");
  expect(await readFile(blog.file("security/two.md"), "utf8")).toContain("발행할 문장");
});

test("주의 항목은 발행 검토 화면에 표시한다", async ({ desk: { page, open, type } }) => {
  await open("둘");
  await type("\n\n#### 소제목");
  await expect(page.locator(".problems-button")).toHaveText("주의 1");
  await page.getByRole("button", { name: "발행", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.locator(".publish-issues")).toContainText("주의");
  await expect(sheet.getByRole("button", { name: "발행하기" })).toBeEnabled();
  await sheet.locator(".publish-issues button").click();
  await expect(page.locator(".cm-activeLine")).toContainText("소제목");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.type("수정한 제목");
  await page.getByRole("button", { name: "발행", exact: true }).click();
  await expect(sheet.locator(".comparison")).toContainText("수정한 제목");
  await expect(sheet.locator(".publish-issues")).toHaveCount(0);
  await sheet.getByRole("button", { name: "그만두기" }).click();
});

test("발행을 막는 문제를 누르면 그 줄로 가고, 고치면 다시 확인한다", async ({ desk }) => {
  const { page, open, type } = desk;
  await open("둘");
  await type("[[없는 글]] ");
  await page.getByRole("button", { name: "발행", exact: true }).click();
  const sheet = page.getByRole("dialog");
  const problems = page.getByRole("region", { name: "문제 목록" });
  await expect(problems).toBeVisible();
  await problems.getByRole("button", { name: /연결할 수 없는 링크/ }).click();
  await expect(page.locator(".cm-activeLine")).toContainText("[[없는 글]]");
  await expect(page.locator(".problems-button")).toHaveText("발행 막힘 1");

  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: "발행", exact: true }).click();
  await expect(sheet.getByRole("heading", { name: "이대로 발행할까요?" })).toBeVisible();
  await sheet.getByRole("button", { name: "그만두기" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("button", { name: /발행 확인 필요|발행 멈춤/ })).toHaveCount(0);
  await expect(page.locator(".pane-head .tag-draft")).toBeVisible();
});

test("새로고침해도 발행 상태가 남고, 검사 실패는 고쳐서 같은 PR에 올린다", async ({ desk, remote }) => {
  const { page, blog, open } = desk;
  remote!.change({ check: "failure" });
  await open("둘");
  await page.getByRole("button", { name: "발행", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "발행하기" }).click();
  await expect(sheet.getByRole("alert")).toContainText("GitHub 검사(validate)에 실패");
  await page.reload();
  const list = page.getByRole("navigation", { name: "글 목록" });
  const editor = page.getByRole("textbox", { name: "Markdown 원문", includeHidden: true });
  await expect(editor).toContainText("두 번째 본문");
  await list.getByRole("button", { name: /^확인 필요/ }).click();
  await list.getByRole("button", { name: "둘 발행 실패" }).click();
  await writeFile(blog.file("security/two.md"), post("둘", "고친 본문"));
  // Wait for the file watcher to update the editor before starting the next check.
  await expect(editor).toContainText("고친 본문");
  remote!.change({ check: "success" });
  await sheet.getByRole("button", { name: "글을 다시 확인하기" }).click();
  await expect(sheet.locator(".comparison")).toContainText("고친 본문");
  await sheet.getByRole("button", { name: "발행하기" }).click();
  await expect(sheet.getByRole("heading", { name: "발행했습니다" })).toBeVisible();
  expect(remote!.state().pulls).toHaveLength(1);
  // A successful post leaves the attention filter once the list catches up.
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await list.getByRole("button", { name: /^전체 / }).click();
  await expect(list.getByRole("link", { name: "둘 공개 글 열기" })).toHaveAttribute("href", /\/blog\/security\/two\//);
});

test("실패한 발행을 지울 때 PR도 닫을지 묻는다", async ({ desk, remote }) => {
  const { page, open } = desk;
  remote!.change({ check: "failure" });
  await open("둘");
  await page.getByRole("button", { name: "발행", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "발행하기" }).click();
  await expect(sheet.getByRole("alert")).toContainText("실패한 단계: Run browser checks");
  await sheet.getByRole("button", { name: "기록 지우기" }).click();
  await expect(sheet).toContainText("PR #1에 올린 글은");
  expect((await new AxeBuilder({ page }).include("dialog").analyze()).violations.map((violation) => violation.id)).toEqual([]);
  await sheet.getByRole("button", { name: "PR 닫고 지우기" }).click();
  await expect(sheet).toHaveCount(0);
  expect(remote!.state().pulls[0]?.state).toBe("closed");
  expect(remote!.origin("branch", "--list")).toBe("* main");
  await expect(page.locator(".pane-head .tag-draft")).toBeVisible();
});
