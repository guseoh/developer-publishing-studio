import { readFile, rm, writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, more, post, test, violations } from "./studio.ts";

const tabs = (page: Page) => page.getByRole("navigation", { name: "열린 글" }).locator(".tab-open");
const active = (page: Page) => page.locator(".tab-open[aria-current=page]");
const editor = (page: Page) => page.getByRole("textbox", { name: "Markdown 원문" });

test("다른 탭에 다녀와도 커서, 스크롤, 되돌리기 기록이 남는다", async ({ desk: { page, blog, open } }) => {
  const long = post("하나", Array.from({ length: 300 }, (_, index) => (index % 40 ? `문단 ${index + 1}` : `## 제목 ${index + 1}`)).join("\n\n"));
  await writeFile(blog.file("jpa/one.md"), long);
  await open("하나");
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" 고친 끝");
  await page.keyboard.press("ArrowLeft");
  const sheet = page.locator(".sheet");
  await sheet.evaluate((element) => {
    element.scrollTop = 4321;
  });
  await page.waitForTimeout(200);
  /** The first line on screen and where it is. */
  const top = () => sheet.evaluate((element) => {
    const edge = element.getBoundingClientRect().top;
    const line = [...element.querySelectorAll(".cm-line")].find((entry) => entry.getBoundingClientRect().bottom > edge)!;
    return { text: line.textContent, offset: Math.round(line.getBoundingClientRect().top - edge) };
  });
  const before = await top();

  await open("둘");
  // Saved on leaving, without waiting for the pause in typing.
  expect(await readFile(blog.file("jpa/one.md"), "utf8")).toBe(`${long} 고친 끝`);
  await expect(tabs(page)).toHaveText(["하나", "둘"]);
  await active(page).focus();
  await page.keyboard.press("Control+Tab");
  await expect(active(page)).toHaveText("하나");
  await expect(editor(page)).toBeFocused();
  await expect.poll(async () => (await top()).text).toBe(before.text);
  expect(Math.abs((await top()).offset - before.offset)).toBeLessThan(3);
  // The preview comes along.
  await expect.poll(() => page.locator(".stage").evaluate((element) => element.scrollTop)).toBeGreaterThan(1000);

  await page.keyboard.type("!");
  await expect(page.locator(".cm-line").last()).toHaveText(" 고친 !끝");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(page.locator(".cm-line").last()).toHaveText("");
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toBe(long);
});

test("탭을 키와 마우스로 옮기고 닫으며, 다시 열어도 남는다", async ({ desk: { page, open } }) => {
  for (const title of ["하나", "둘", "윈도우 글"]) await open(title);
  await expect(tabs(page)).toHaveText(["하나", "둘", "윈도우 글"]);
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press("Control+Tab");
  await expect(active(page)).toHaveText("하나");
  await page.keyboard.press("Control+Shift+Tab");
  await expect(active(page)).toHaveText("윈도우 글");
  // Twice at once goes two tabs further.
  await page.evaluate(() => {
    for (let count = 0; count < 2; count += 1) document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "Tab", key: "Tab", ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await expect(active(page)).toHaveText("둘");

  await page.reload();
  await expect(tabs(page)).toHaveText(["하나", "둘", "윈도우 글"]);
  await expect(active(page)).toHaveText("둘");

  await page.keyboard.press("Control+w");
  await expect(tabs(page)).toHaveText(["하나", "윈도우 글"]);
  await expect(active(page)).toHaveText("윈도우 글");
  await tabs(page).first().click({ button: "middle" });
  await expect(tabs(page)).toHaveText(["윈도우 글"]);
  await open("둘");
  await more(page, "다른 탭 모두 닫기");
  await expect(tabs(page)).toHaveText(["둘"]);
  await page.getByRole("button", { name: "둘 탭 닫기" }).click();
  await expect(page.getByText("무엇을 쓸까요?")).toBeVisible();
  await expect(page.locator(".tabs")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("무엇을 쓸까요?")).toBeVisible();
});

test("열린 글 목록에서 이동하고 고정 탭을 유지하며 닫은 탭을 복원한다", async ({ desk: { page, open } }) => {
  for (const title of ["하나", "둘", "윈도우 글"]) await open(title);
  await more(page, "탭 고정");
  await expect(tabs(page)).toHaveText(["윈도우 글", "하나", "둘"]);
  await page.getByRole("button", { name: "열린 글 목록" }).click();
  await page.getByRole("menuitem", { name: /jpa\/one.md/ }).click();
  await expect(active(page)).toHaveText("하나");
  await more(page, "오른쪽 탭 닫기");
  await expect(tabs(page)).toHaveText(["윈도우 글", "하나"]);
  await page.keyboard.press("Control+Shift+t");
  await expect(active(page)).toHaveText("둘");
  await more(page, "다른 탭 모두 닫기");
  await expect(tabs(page)).toHaveText(["윈도우 글", "둘"]);
  await page.reload();
  await expect(tabs(page).first().locator(".pin")).toBeVisible();
});

test("다른 탭의 파일이 바뀌면 새 내용을 보이고, 지워지면 탭을 뺀다", async ({ desk: { page, blog, open, type } }) => {
  await open("하나");
  await type("내가 쓴 문장");
  await open("둘");
  await writeFile(blog.file("jpa/one.md"), post("하나", "밖에서 바꾼 본문"));
  await tabs(page).first().click();
  await expect(page.locator(".sheet .cm-content")).toContainText("밖에서 바꾼 본문");
  await page.waitForTimeout(1300);
  expect(await readFile(blog.file("jpa/one.md"), "utf8")).toBe(post("하나", "밖에서 바꾼 본문"));

  await rm(blog.file("security/two.md"));
  await expect(tabs(page)).toHaveText(["하나"]);
});

test("저장할 수 없는 글의 탭은 닫지 않고, 지워진 글을 닫으면 옆 탭으로 간다", async ({ desk: { page, blog, open, type } }) => {
  await open("둘");
  await open("하나");
  await type("아직 저장 안 됨");
  await rm(blog.file("jpa/one.md"));
  await expect(page.getByText("이 글의 파일이 삭제됐습니다. 편집하던 내용은")).toBeVisible();
  await page.keyboard.press("Control+w");
  await expect(page.getByRole("status")).toContainText("먼저 어떻게 할지 골라 주세요");
  await expect(page.locator(".sheet .cm-content")).toContainText("아직 저장 안 됨");
  await page.getByRole("button", { name: "글 닫기" }).click();
  await expect(active(page)).toHaveText("둘");
  await expect(tabs(page)).toHaveText(["둘"]);
});
