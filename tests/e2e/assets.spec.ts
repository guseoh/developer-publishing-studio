import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { expect, more, post, test, violations } from "./studio.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

test("이미지 이름을 바꾸면 쓰는 글이 모두 바뀌고 열린 글도 새 이름을 보여 준다", async ({ desk: { page, blog, open, type } }) => {
  await writeFile(blog.file("jpa/image 1.png"), PNG);
  await writeFile(blog.file("jpa/one.md"), post("하나", '![흐름](<image 1.png> "caption: 설명")'));
  await writeFile(blog.file("security/two.md"), post("둘", "![[jpa/image 1.png|설명|200]]", "draft: true\n"));
  await open("하나");
  // Typed just before, so it is not on disk yet.
  await type("방금 쓴 문장");
  await more(page, "이미지 관리");
  const manager = page.getByRole("dialog", { name: "이미지 관리" });
  const row = manager.getByRole("listitem").filter({ hasText: "image 1.png" });
  await expect(row).toContainText("둘");
  await expect(row.locator("img")).toHaveJSProperty("naturalWidth", 1);
  expect(await violations(page)).toEqual([]);

  await row.getByRole("button", { name: "이름 바꾸기" }).click();
  const dialog = page.getByRole("dialog", { name: "이미지 이름 바꾸기" });
  const name = dialog.getByLabel("새 파일 이름");
  await expect(name).toHaveValue("one-배경");
  await name.fill("persistence flow");
  await expect(dialog).toContainText("바뀐 이름: persistence-flow.png");
  await name.press("Enter");
  await expect(dialog).toContainText("글 2개의 이미지 주소를 함께 바꿉니다");
  await expect(dialog.locator(".cm-content")).toContainText("persistence-flow.png");
  expect(await violations(page)).toEqual([]);
  expect(existsSync(blog.file("jpa/image 1.png"))).toBe(true);
  await dialog.getByRole("button", { name: "이름 바꾸기" }).click();

  await expect(manager.getByRole("listitem").filter({ hasText: "persistence-flow.png" })).toBeVisible();
  await expect(manager).not.toContainText("image 1.png");
  await manager.getByRole("button", { name: "닫기" }).click();
  await expect(page.getByRole("textbox", { name: "Markdown 원문" })).toContainText("](persistence-flow.png");
  await expect(page.getByRole("status")).toContainText("사이트의 모든 글에 반영됩니다");
  expect(await readFile(blog.file("jpa/one.md"), "utf8")).toBe(`${post("하나", '![흐름](persistence-flow.png "caption: 설명")')}방금 쓴 문장`);
  expect(await readFile(blog.file("security/two.md"), "utf8")).toContain("![[jpa/persistence-flow.png|설명|200]]");
  expect(existsSync(blog.file("jpa/image 1.png"))).toBe(false);
});

test("안 쓰는 이미지를 휴지통으로 옮기고 되돌린다", async ({ desk: { page, blog } }) => {
  await writeFile(blog.file("jpa/left.png"), PNG);
  await writeFile(blog.file("security/left.png"), PNG);
  await page.getByRole("button", { name: /^블로그 메뉴/ }).click();
  await page.getByRole("menuitem", { name: "이미지 관리" }).click();
  const manager = page.getByRole("dialog", { name: "이미지 관리" });
  await manager.getByRole("button", { name: "안 쓰는 이미지 2" }).click();
  await manager.getByRole("button", { name: "모두 휴지통으로" }).click();
  await expect(manager).toContainText("안 쓰는 이미지가 없습니다.");
  expect(existsSync(blog.file("jpa/left.png"))).toBe(false);
  await manager.getByRole("button", { name: "휴지통 2" }).click();
  expect(await violations(page)).toEqual([]);
  await manager.getByRole("listitem").filter({ hasText: "jpa/left.png" }).getByRole("button", { name: "되돌리기" }).click();
  await expect(manager.getByRole("button", { name: "휴지통 1" })).toBeVisible();
  expect(await readFile(blog.file("jpa/left.png"))).toEqual(PNG);
});

test("외부 링크를 확인하고 예외로 두고 그 줄로 간다", async ({ desk: { page, blog, open } }) => {
  await mkdir(blog.file("links"));
  await writeFile(blog.file("links/post.md"), post("링크 글", "[문서](https://docs.invalid/page#top)\n\n[공식](https://other.invalid/)"));
  await open("링크 글");
  await more(page, "외부 링크 확인");
  const dialog = page.getByRole("dialog", { name: "외부 링크 확인" });
  const row = dialog.getByRole("listitem").filter({ hasText: "docs.invalid/page" });
  await expect(row).toContainText("확인 전");
  await dialog.getByRole("button", { name: "지금 확인" }).click();
  await expect(row).toContainText("확인 필요");
  await expect(dialog.getByRole("button", { name: "지금 확인" })).toBeEnabled();
  expect(await violations(page)).toEqual([]);

  await row.getByRole("button", { name: "예외로 두기" }).click();
  await row.getByLabel("예외로 두는 이유").fill("사내 문서");
  await row.getByLabel("예외로 두는 이유").press("Enter");
  await expect(row).toContainText("예외");
  await expect(row).toContainText("사내 문서");
  await row.getByRole("button", { name: "예외 해제" }).click();
  await expect(row).toContainText("확인 필요");

  await row.getByRole("button", { name: "12줄" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".cm-activeLine").first()).toContainText("docs.invalid");
});
