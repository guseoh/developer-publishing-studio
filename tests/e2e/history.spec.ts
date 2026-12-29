import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, post, test } from "./studio.ts";

test.use({ onGitHub: true });

test("현재 줄의 커밋을 보고 이전 글과 비교해 되돌린다", async ({ desk: { page, blog, open, type }, remote }) => {
  const git = remote!.git;
  await writeFile(blog.file("jpa/one.md"), post("하나", "첫 문장\n\n둘째 문장"));
  git("commit", "--quiet", "-am", "문장 추가");
  await writeFile(blog.file("jpa/one.md"), post("하나", "첫 문장\n\n고친 문장"));
  git("commit", "--quiet", "-am", "둘째 문장 수정");
  await open("하나");
  const status = page.locator(".status");
  const line = (text: string) => page.locator(".sheet .cm-line").filter({ hasText: text });

  await line("첫 문장").click();
  await expect(status.getByRole("button", { name: "문장 추가" })).toBeVisible();
  await line("고친 문장").click();
  await status.getByRole("button", { name: "둘째 문장 수정" }).click();

  const dialog = page.getByRole("dialog", { name: "커밋 기록" });
  const list = dialog.getByRole("list", { name: "기록" });
  await expect(list.getByRole("button")).toHaveText([/^둘째 문장 수정/, /^문장 추가/, /^처음/]);
  await expect(list.getByRole("button", { pressed: true })).toContainText("둘째 문장 수정");
  await expect(dialog.locator(".cm-deletedChunk")).toContainText("둘째 문장");
  await expect(dialog.getByRole("button", { name: "되돌리기" })).toHaveCount(0);
  expect((await new AxeBuilder({ page }).include("dialog").analyze()).violations.map((violation) => violation.id)).toEqual([]);

  await dialog.getByRole("button", { name: "지금 글과 비교" }).click();
  await expect(dialog).toContainText("지금 내용과 같습니다");
  await expect(dialog.getByRole("button", { name: "이 커밋의 글로 되돌리기" })).toBeDisabled();
  await list.getByRole("button", { name: "문장 추가" }).click();
  await expect(dialog.locator(".cm-deletedChunk")).toContainText("고친 문장");
  await dialog.getByRole("button", { name: "이 커밋의 글로 되돌리기" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toBe(post("하나", "첫 문장\n\n둘째 문장"));
  expect(git("log", "--format=%s", "-1")).toBe("둘째 문장 수정");

  await page.keyboard.press("Control+z");
  await expect(line("고친 문장")).toBeVisible();
  await type("새 문장");
  await expect(status).toContainText("아직 커밋하지 않은 줄");
  expect((await new AxeBuilder({ page }).analyze()).violations.map((violation) => violation.id)).toEqual([]);
});

test("전체 기록이 없으면 알리고, 오래된 줄의 커밋을 목록에서 바로 보여 준다", async ({ desk: { page, blog, open }, remote }) => {
  const git = remote!.git;
  const cut = git("rev-parse", "HEAD");
  for (let i = 1; i <= 12; i += 1) {
    await writeFile(blog.file("jpa/one.md"), post("하나", `본문입니다.\n\n문장 ${i}`));
    git("commit", "--quiet", "-am", `수정 ${i}`);
  }
  await open("하나");
  const status = page.locator(".status");
  await page.locator(".sheet .cm-line").filter({ hasText: "본문입니다" }).click();
  await status.getByRole("button", { name: "처음" }).click();
  const dialog = page.getByRole("dialog", { name: "커밋 기록" });
  await expect(dialog.getByRole("list", { name: "기록" }).getByRole("button", { pressed: true })).toBeInViewport({ ratio: 1 });
  await expect(dialog).not.toContainText("--unshallow");
  await dialog.getByRole("button", { name: "닫기" }).click();

  await writeFile(path.join(blog.root, ".git/shallow"), `${cut}\n`);
  await page.evaluate(() => dispatchEvent(new Event("focus")));
  await status.getByRole("button", { name: "받지 않은 옛 커밋" }).click();
  await expect(dialog).toContainText("git fetch --unshallow");
  expect((await new AxeBuilder({ page }).include("dialog").analyze()).violations.map((violation) => violation.id)).toEqual([]);
});

test("빠른 열기와 명령 팔레트에서 Git 비교 및 스테이징으로 이동한다", async ({ desk: { page, blog }, remote }) => {
  test.setTimeout(90_000);
  await writeFile(blog.file("jpa/one.md"), post("하나", "## 확인\n\n고친 문장"));
  await page.keyboard.press("Control+p");
  await page.getByRole("searchbox", { name: "빠른 열기 검색" }).fill("one.md");
  await expect(page.getByRole("dialog").getByRole("button", { name: /jpa\/one.md/ })).toBeVisible();
  await page.getByRole("searchbox", { name: "빠른 열기 검색" }).press("Enter");
  await expect(page.locator(".sheet .cm-content")).toContainText("고친 문장");
  await expect(page.locator(".sheet .git-modified, .sheet .git-added").first()).toBeVisible();
  await page.keyboard.press("Control+Shift+p");
  await page.getByRole("button", { name: "HEAD와 비교" }).click();
  await expect(page.locator(".comparison")).toContainText("고친 문장");
  await page.keyboard.press("Escape");
  await page.locator(".branch").click();
  const dialog = page.getByRole("dialog", { name: "Git 변경 사항" });
  await dialog.getByRole("button", { name: /one.md/ }).click();
  await expect(dialog.locator("pre")).toContainText("+고친 문장");
  await dialog.getByRole("button", { name: "스테이징", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "스테이징 취소" })).toBeVisible({ timeout: 20000 });
  expect(remote!.git("diff", "--cached", "--name-only")).toContain("jpa/one.md");
});
