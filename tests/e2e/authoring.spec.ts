import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, more, post, test } from "./studio.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const editor = (page: Page) => page.getByRole("textbox", { name: "Markdown 원문" });
const info = (page: Page) => page.getByRole("region", { name: "글 정보" });
const suggestions = (page: Page) => page.locator(".cm-tooltip-autocomplete");
const violations = async (page: Page) => (await new AxeBuilder({ page }).exclude("iframe").analyze()).violations.map((entry) => `${entry.id}: ${entry.nodes[0]?.html}`);

/** Presses a key in the suggestion list. The editor ignores keys pressed right after the list opens. */
async function accept(page: Page, key = "Enter") {
  await page.waitForTimeout(120);
  await page.keyboard.press(key);
}

/** Sends files the way a screenshot tool (paste) or a file manager (drop) does. */
async function give(page: Page, kind: "paste" | "drop", files: { name: string; type?: string }[], text = "") {
  await editor(page).evaluate((element, { kind, files, text, png }) => {
    const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
    const data = new DataTransfer();
    for (const { name, type = "image/png" } of files) data.items.add(new File([bytes], name, { type }));
    if (text) data.setData("text/plain", text);
    const { x, y } = element.getBoundingClientRect();
    element.dispatchEvent(kind === "paste"
      ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })
      : new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true, clientX: x + 40, clientY: y + 30 }));
  }, { kind, files, text, png: PNG });
}

test("새 글 하나를 처음부터 끝까지 쓴다", async ({ desk: { page, blog } }) => {
  await page.getByRole("button", { name: "새 글", exact: true }).click();
  const create = page.getByRole("dialog", { name: "새 글" });
  await create.getByLabel("제목").fill("페치 조인: 왜 필요할까?");
  await create.getByLabel("폴더/파일 이름").fill("Jpa/Fetch");
  await create.getByRole("button", { name: "초안 만들기" }).click();
  await expect(create.getByRole("alert")).toContainText("경로가 올바르지 않습니다");
  expect(await violations(page)).toEqual([]);
  await create.getByLabel("폴더/파일 이름").fill("jpa/fetch-join");
  await create.getByRole("button", { name: "초안 만들기" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "페치 조인: 왜 필요할까?" })).toBeVisible();

  await info(page).getByRole("textbox", { name: "설명" }).fill("N+1 문제를 줄인다");
  await info(page).getByRole("combobox", { name: "태그" }).fill("스프링");
  await page.keyboard.press("Enter");
  await info(page).getByRole("combobox", { name: "시리즈" }).selectOption("jpa-basics");
  expect(await violations(page)).toEqual([]);

  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n/call");
  await expect(suggestions(page)).toContainText("콜아웃 상자");
  await accept(page);
  await expect(suggestions(page).getByRole("option")).toHaveText(["NOTE", "TIP", "WARNING"]);
  await accept(page, "ArrowDown");
  await accept(page);
  await page.keyboard.press("Tab");
  await page.keyboard.type("먼저 볼 것");
  await page.keyboard.press("Tab");
  await page.keyboard.type("[[하");
  await expect(suggestions(page).getByRole("option")).toHaveCount(1);
  await accept(page);
  await page.keyboard.type("를 읽는다.");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");

  await give(page, "paste", [{ name: "image.png" }]);
  const image = page.getByRole("dialog", { name: "이미지 넣기" });
  await expect(image.getByLabel("파일 이름")).toHaveValue("fetch-join-배경");
  await expect(image.getByRole("button", { name: "저장하고 넣기" })).toBeDisabled();
  await image.getByLabel("설명").fill("조인 [흐름]");
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(image).toBeHidden();

  const expected = `---
title: "페치 조인: 왜 필요할까?"
description: "N+1 문제를 줄인다"
date: 2026-12-01
category: "JPA"
tags:
  - JPA
  - Spring
series: jpa-basics
chapter: 1
draft: true
---

## 배경

> [!TIP] 먼저 볼 것
> [[하나]]를 읽는다.

![조인 \\[흐름\\]](fetch-join-배경.png)`;
  await expect.poll(() => readFile(blog.file("jpa/fetch-join.md"), "utf8")).toBe(expected);
  expect(await readFile(blog.file("jpa/fetch-join-배경.png"))).toEqual(Buffer.from(PNG, "base64"));
  await expect(page.frameLocator("iframe").locator("main")).toContainText("먼저 볼 것");
});

test("글 정보 폼은 고친 줄만 바꾸고, 해석할 수 없으면 잠근다", async ({ desk: { page, blog, open } }) => {
  await open("윈도우 글");
  const before = await readFile(blog.file("jpa/crlf.md"), "utf8");
  const title = info(page).getByLabel("제목");
  await title.press("End");
  await title.pressSequentially(" 편집");
  await expect(title).toHaveValue("윈도우 글 편집");
  await info(page).getByLabel("작성일").fill("2026-12-24");
  await expect.poll(() => readFile(blog.file("jpa/crlf.md"), "utf8")).toBe(before.replace('"윈도우 글"', '"윈도우 글 편집"').replace("2026-12-01", "2026-12-24"));

  await more(page, "글 정보 원문 보기");
  await info(page).getByText("다른 항목").click();
  await info(page).getByLabel("검증 환경").fill("Java: 21\nSpring Boot: 3.5");
  await info(page).getByLabel("다루는 것").fill("첫째\n\n둘째");
  await info(page).getByRole("button", { name: "JPA 태그 빼기" }).click();
  await info(page).getByLabel("초안").check();
  await expect(editor(page)).toContainText('tags: []');
  await expect(editor(page)).toContainText('Spring Boot: "3.5"');
  await expect(editor(page)).toContainText("- 둘째");
  await info(page).getByLabel("초안").uncheck();
  await expect(editor(page)).not.toContainText("draft");

  await page.keyboard.press("Control+s");
  await expect(page.locator(".status-save")).toHaveText("저장됨");
  // Changes made in the text and by other programs show up in the form.
  await writeFile(blog.file("jpa/crlf.md"), before);
  await expect(title).toHaveValue("윈도우 글");
  await writeFile(blog.file("jpa/crlf.md"), before.replace('title: "윈도우 글"', 'title: "윈도우 글'));
  await expect(info(page)).toContainText("YAML 형식이 올바르지 않습니다");
  await expect(title).toBeHidden();
});

test("폼에서도 한글 조합 중에는 글을 바꾸지 않는다", async ({ desk: { page, open } }) => {
  await open("하나");
  await more(page, "글 정보 원문 보기");
  await info(page).getByLabel("제목").press("End");
  const input = await page.context().newCDPSession(page);
  await input.send("Input.imeSetComposition", { text: "구", selectionStart: 1, selectionEnd: 1 });
  await expect(info(page).getByLabel("제목")).toHaveValue("하나구");
  await expect(editor(page)).not.toContainText("하나구");
  await input.send("Input.insertText", { text: "글" });
  await expect(info(page).getByLabel("제목")).toHaveValue("하나글");
  await expect(editor(page)).toContainText('title: "하나글"');
});

test("새 시리즈를 만들어 바로 쓴다", async ({ desk: { page, blog, open } }) => {
  await open("하나");
  await more(page, "글 정보 원문 보기");
  await info(page).getByLabel("시리즈").selectOption({ label: "새 시리즈 만들기…" });
  const dialog = page.getByRole("dialog", { name: "새 시리즈" });
  await dialog.getByLabel("제목").fill("운영 기록: 배포");
  await expect(dialog.getByLabel("주소")).toHaveValue("운영-기록-배포");
  await dialog.getByLabel("설명").fill("배포하며 남긴 기록");
  await page.keyboard.press("Enter");
  await expect(info(page).getByLabel("시리즈")).toHaveValue("운영-기록-배포");
  await expect(info(page).getByLabel("시리즈").locator("option:checked")).toHaveText("운영 기록: 배포");
  await expect(editor(page)).toContainText("chapter: 1");
  expect(await readFile(path.join(blog.root, "src/data/series.json"), "utf8")).toContain('"id": "운영-기록-배포"');
});

test("이미지를 끌어 놓고, 여러 장은 하나씩 이름을 정한다", async ({ desk: { page, blog, open } }) => {
  await open("하나");
  await give(page, "drop", [{ name: "a.png" }, { name: "b.png" }, { name: "memo.txt", type: "text/plain" }]);
  const dialog = page.getByRole("dialog", { name: "이미지 넣기" });
  await dialog.getByLabel("설명").fill("첫째");
  await dialog.getByLabel("파일 이름").fill("구조 그림");
  await expect(dialog).toContainText("구조-그림으로 저장합니다");
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("설명")).toHaveValue("");
  await dialog.getByLabel("설명").fill("둘째");
  await dialog.getByLabel("파일 이름").fill("구조-그림");
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("같은 이름의 파일이 이미 있습니다");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(editor(page)).toContainText("![첫째](구조-그림.png)");
  await expect(editor(page)).not.toContainText("둘째");
  expect((await readdir(blog.file("jpa"))).filter((name) => name.endsWith(".png"))).toEqual(["구조-그림.png"]);
});

test("글자가 함께 복사된 이미지는 글자로 붙여넣는다", async ({ desk: { page, open } }) => {
  await open("하나");
  await editor(page).click();
  await give(page, "paste", [{ name: "image.png" }], "표에서 복사한 글자");
  await expect(editor(page)).toContainText("표에서 복사한 글자");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("단축키는 한글 입력 상태에서도 VS Code와 같이 동작한다", async ({ desk: { page, open } }) => {
  await open("하나");
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("단어");
  await page.keyboard.press("Shift+Home");
  const press = (code: string, key: string, keys = {}) => editor(page).evaluate((element, init) => element.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, ...init })), { code, key, ...keys });
  const last = page.locator(".cm-line").last();
  expect(await press("KeyE", "ㄷ")).toBe(false);
  await expect(last).toHaveText("`단어`");
  await press("KeyE", "ㄷ");
  await press("KeyB", "ㅠ");
  await expect(last).toHaveText("**단어**");
  await press("KeyB", "ㅠ");
  await page.keyboard.press("Control+x");
  await expect(last).toHaveText("> 단어");
  await page.keyboard.press("Control+Shift+x");
  await expect(last).toHaveText("단어");
  await page.keyboard.press("Control+Alt+e");
  await expect(last).toHaveText("```");
  await page.keyboard.press("Control+z");
  await expect(last).toHaveText("단어");

  await page.keyboard.press("Control+q");
  await expect(page.getByRole("region", { name: "미리보기" })).toBeHidden();
  await page.keyboard.press("Control+Shift+a");
  await expect(page.getByRole("navigation", { name: "글 목록" })).toBeHidden();
  await page.keyboard.press("Control+Alt+l");
  await expect(page.getByRole("status")).toHaveText("이미 포맷이 맞습니다.");
});

test("조합 중인 글자를 끝낸 뒤 단축키를 적용한다", async ({ desk: { page, open } }) => {
  await open("하나");
  await editor(page).click();
  await page.keyboard.press("Control+End");
  const input = await page.context().newCDPSession(page);
  await input.send("Input.imeSetComposition", { text: "글", selectionStart: 1, selectionEnd: 1 });
  await page.keyboard.press("Control+x");
  await expect(page.locator(".cm-line").last()).toHaveText("> 글");
});

test("Ctrl+X를 잘라내기로 되돌릴 수 있다", async ({ desk: { page, open } }) => {
  await open("하나");
  await more(page, "단축키");
  expect(await violations(page)).toEqual([]);
  await page.getByLabel("Ctrl+X를 잘라내기 대신 인용에 쓰기").uncheck();
  await page.getByRole("button", { name: "닫기" }).click();
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("지울 말");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Control+x");
  await expect(page.locator(".cm-line").last()).toHaveText("");
});

test("제안은 쓸 수 있는 곳에서만 나온다", async ({ desk: { page, blog, open, type } }) => {
  await writeFile(blog.file("jpa/그림 하나.png"), Buffer.from(PNG, "base64"));
  await writeFile(blog.file("security/other.png"), Buffer.from(PNG, "base64"));
  await open("하나");
  const options = suggestions(page).getByRole("option");
  await type("![[");
  await expect(options).toHaveText(["그림 하나.png", "security/other.png"]);
  await accept(page);
  await type("\n![설명](");
  await expect(options).toHaveText(["그림 하나.png"]);
  await accept(page);
  await type("\njava");
  await expect(options).toHaveCount(1);
  await accept(page, "Tab");
  await page.keyboard.type("/api");
  await page.waitForTimeout(500);
  await expect(suggestions(page)).toBeHidden();
  const lines = await page.locator(".cm-line").allTextContents();
  expect(lines.slice(-5)).toEqual(["![[그림 하나.png]]", "![설명](<그림 하나.png>)", "```java", "/api", "```"]);
});

test("Tab으로 목록을 한 단계 들여쓴다", async ({ desk: { page, blog, open, type } }) => {
  await open("하나");
  await type("1. 가\n나");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.type("다");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Control+s");
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toContain(`${post("하나")}1. 가\n   `);
});

test("대화 상자를 닫으면 쓰던 자리로 돌아온다", async ({ desk }) => {
  const { page, open, type } = desk;
  const active = page.locator(".cm-activeLine");
  await open("하나");
  await type("\n\n\n\n쓰던 줄");
  await page.keyboard.press("Control+Alt+KeyL");
  await page.getByRole("dialog").getByRole("button", { name: "취소" }).click();
  await page.keyboard.type(" 가");
  await expect(active).toHaveText("쓰던 줄 가");
  await page.keyboard.press("Control+Alt+KeyL");
  await page.getByRole("dialog").getByRole("button", { name: "적용" }).click();
  await page.keyboard.type(" 나");
  await expect(active).toHaveText("쓰던 줄 가 나");
  await page.keyboard.press("Control+s");
  await page.locator(".cm-content").evaluate((element) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "image.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.getByRole("dialog").getByRole("button", { name: "취소" }).click();
  await page.keyboard.type(" 다");
  await expect(active).toHaveText("쓰던 줄 가 나 다");
});

test("숨긴 글 정보는 모두 선택해 지워도 남는다", async ({ desk: { page, blog, open } }) => {
  await open("하나");
  await expect(editor(page)).not.toContainText("category");
  await editor(page).click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("새로 쓴 글");
  await page.keyboard.press("Control+s");
  const [head] = post("하나").split("\n\n");
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toBe(`${head}\n새로 쓴 글`);
  await info(page).getByLabel("제목").fill("하나 둘");
  await editor(page).click();
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+s");
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toBe(post("하나"));
  await more(page, "글 정보 원문 보기");
  await expect(editor(page)).toContainText("category: JPA");
});

test("제목에서 Enter를 누르면 설명을 거쳐 본문으로 간다", async ({ desk: { page, blog, open } }) => {
  await open("하나");
  await info(page).getByLabel("제목").press("Enter");
  await expect(info(page).getByLabel("설명")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type("첫 문장");
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toBe(post("하나").replace("---\n\n", "---\n첫 문장\n"));
});
