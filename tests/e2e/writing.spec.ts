import { readFile, rm, writeFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, more, post, test, violations } from "./studio.ts";

const saved = (page: Page) => expect(page.locator(".status-save")).toHaveText("저장됨");

test("처음 실행해 블로그를 열고, 쓰고, 미리보기로 확인한다", async ({ page, blog, bare }) => {
  await page.goto(bare.url);
  expect(page.url()).not.toContain("token");
  await page.getByLabel("폴더 경로").fill(`${blog.root}/없는폴더`);
  await page.getByRole("button", { name: "열기" }).click();
  await expect(page.getByRole("alert")).toContainText("폴더를 찾을 수 없습니다");
  await page.getByLabel("폴더 경로").fill(blog.root);
  await page.getByRole("button", { name: "열기" }).click();
  await expect(page.getByText("node check.mjs")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.getByRole("button", { name: "허용하고 열기" }).click();

  await page.getByRole("button", { name: "윈도우 글" }).click();
  await expect(page.locator(".stage")).toContainText("본문입니다.");
  const before = await readFile(blog.file("jpa/crlf.md"), "utf8");
  await page.getByRole("textbox", { name: "Markdown 원문" }).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("새로 쓴 문장");
  await expect(page.locator(".stage")).toContainText("새로 쓴 문장");
  await saved(page);
  expect(await readFile(blog.file("jpa/crlf.md"), "utf8")).toBe(`${before}새로 쓴 문장`);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "윈도우 글" })).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test("글을 열고 옮겨 다니기만 하면 파일을 바꾸지 않는다", async ({ desk: { page, blog, open } }) => {
  const files = ["jpa/one.md", "jpa/crlf.md", "security/two.md"];
  const before = await Promise.all(files.map((file) => readFile(blog.file(file))));
  for (const title of ["하나", "윈도우 글", "둘", "하나"]) await open(title);
  await page.keyboard.press("Control+s");
  await page.waitForTimeout(1300);
  expect(await Promise.all(files.map((file) => readFile(blog.file(file))))).toEqual(before);
});

test("다른 글로 옮기기 전에 저장한다", async ({ desk: { blog, open, type } }) => {
  await open("하나");
  await type("급히 쓴 문장");
  await open("둘");
  expect(await readFile(blog.file("jpa/one.md"), "utf8")).toContain("급히 쓴 문장");
});

test("한글 조합이 끝나기 전에는 저장하지 않는다", async ({ desk: { page, blog, open } }) => {
  await open("하나");
  await page.getByRole("textbox", { name: "Markdown 원문" }).click();
  await page.keyboard.press("Control+End");
  const input = await page.context().newCDPSession(page);
  await input.send("Input.imeSetComposition", { text: "하", selectionStart: 1, selectionEnd: 1 });
  await page.waitForTimeout(1600);
  expect(await readFile(blog.file("jpa/one.md"), "utf8")).toBe(post("하나"));
  await input.send("Input.imeSetComposition", { text: "한", selectionStart: 1, selectionEnd: 1 });
  await input.send("Input.insertText", { text: "한" });
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toBe(`${post("하나")}한`);
});

test("문제를 누르면 그 줄로 가고, 고치면 사라진다", async ({ desk: { page, blog, open, type } }) => {
  await open("하나");
  await type("[[없는 글]]");
  await page.getByRole("button", { name: "발행 막힘 1" }).click();
  const problem = page.getByRole("region", { name: "문제 목록" }).getByRole("button", { name: /연결할 수 없는 링크/ });
  await expect(problem).toContainText("발행 막힘");
  await expect(problem).toContainText("5줄");
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press("Control+Home");
  await problem.click();
  await page.keyboard.press("Shift+End");
  await page.keyboard.type("고친 문장");
  await expect(page.getByText("이 글에는 문제가 없습니다.")).toBeVisible();
  expect(await readFile(blog.file("jpa/one.md"), "utf8")).toBe(`${post("하나")}고친 문장`);
});

test("독립 미리보기는 목차 이동과 본문 수정, 확대 후에도 읽던 문단을 유지한다", async ({ desk: { page, blog, open, type } }) => {
  await writeFile(blog.file("jpa/one.md"), post("하나", "# 시작\n\n" + "첫 문단\n\n".repeat(40) + "## 중간\n\n" + "다음 문단\n\n".repeat(40)));
  await open("하나");
  const stage = page.locator(".stage");
  const sync = page.getByRole("button", { name: "스크롤 연동" });
  const heading = stage.getByRole("heading", { name: "중간" });
  await expect(heading).toBeAttached();
  await sync.click();
  await page.getByRole("button", { name: "목차" }).click();
  await page.getByRole("menuitem", { name: "중간" }).click();
  await expect(heading).toBeInViewport();
  await page.getByRole("button", { name: "목차" }).click();
  await expect(page.getByRole("menuitem", { name: "중간" })).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  await type("추가한 문장");
  await expect(stage).toContainText("추가한 문장");
  await expect(heading).toBeInViewport();
  await page.getByRole("button", { name: "미리보기 확대" }).click();
  await expect(page.getByRole("region", { name: "편집" })).toBeHidden();
  await page.getByRole("button", { name: "모바일 본문 폭" }).click();
  await expect(stage.locator("article")).toHaveCSS("width", "390px");
  await page.getByRole("button", { name: "코드 줄바꿈" }).click();
  await expect(heading).toBeInViewport();
  await page.getByRole("button", { name: "분할 복귀" }).click();
  await expect(heading).toBeInViewport();
  await sync.click();
  await expect(stage.getByText("추가한 문장")).toBeInViewport();
  await page.getByRole("button", { name: "미리보기 닫기" }).click();
  await expect(stage).toHaveCount(0);
});

test("미리보기는 저장을 기다리지 않고, 바뀐 곳만 다시 그린다", async ({ desk: { page, blog, open, type } }) => {
  await writeFile(blog.file("jpa/one.md"), post("하나", `첫 문단\n\n+++접힌 내용\n\n${"긴 글\n\n".repeat(60)}![그림](a.png)`));
  await writeFile(blog.file("jpa/a.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  await open("하나");
  const stage = page.locator(".stage");
  await stage.getByText("상자").click();
  const picture = stage.getByRole("button", { name: "그림 확대" });
  await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1);
  await picture.click();
  await expect(page.getByRole("dialog", { name: "그림" })).toBeVisible();
  await page.keyboard.press("Escape");
  await stage.getByText("첫 문단").evaluate((element) => element.setAttribute("data-same", ""));

  await type("[둘](/blog/security/two/) [밖](https://example.com/) 끝 문장");
  await expect(stage.getByText("끝 문장")).toBeInViewport();
  await expect(stage.locator("[data-same]")).toHaveText("첫 문단");
  await expect(stage.getByText("접힌 내용")).toBeVisible();
  expect(await violations(page)).toEqual([]);

  // The preview follows the editor.
  await page.locator(".sheet").evaluate((element) => (element.scrollTop = 0));
  await expect(stage.getByText("첫 문단")).toBeInViewport();

  await type("\n\n해석 불가");
  await expect(page.getByRole("region", { name: "미리보기" }).getByRole("status")).toContainText("잘못된 문법입니다.");
  await expect(stage).toContainText("끝 문장");
  for (let index = 0; index < 5; index += 1) await page.keyboard.press("Backspace");
  await expect(page.getByRole("region", { name: "미리보기" }).getByRole("status")).toHaveCount(0);

  await page.context().route("https://example.com/", (route) => route.fulfill({ body: "밖" }));
  const outside = page.waitForEvent("popup");
  await stage.getByRole("link", { name: "밖" }).click();
  expect((await outside).url()).toBe("https://example.com/");
  await stage.getByRole("link", { name: "둘" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "둘" })).toBeVisible();
  await expect(stage).toContainText("두 번째 본문");
});

test("쓰지 않는 줄의 Markdown 기호를 숨기고 파일은 그대로 둔다", async ({ desk: { page, blog, open } }) => {
  const source = post("하나", "**굵은** 글과 [[둘|다른 글]]\n\n> 인용\n\n- 항목 `코드`\n\n끝");
  await writeFile(blog.file("jpa/one.md"), source);
  await open("하나");
  const line = (text: string) => page.locator(".cm-line").filter({ hasText: text });
  await expect(line("글과")).toHaveText("굵은 글과 다른 글");
  await expect(line("인용")).toHaveText("인용");
  await expect(line("항목")).toHaveText("• 항목 코드");
  expect(await violations(page)).toEqual([]);

  // Marks come back once the mouse is up, so that the text does not move while selecting.
  await line("글과").hover({ position: { x: 14, y: 14 } });
  await page.mouse.down();
  await expect(page.getByRole("textbox", { name: "Markdown 원문" })).toBeFocused();
  await expect(line("글과")).toHaveText("굵은 글과 다른 글");
  await page.mouse.up();
  await expect(line("글과")).toHaveText("**굵은** 글과 [[둘|다른 글]]");
  await page.keyboard.press("ArrowDown");
  await expect(line("글과")).toHaveText("굵은 글과 다른 글");
  await page.keyboard.press("ArrowDown");
  await expect(line("인용")).toHaveText("> 인용");

  await more(page, "Markdown 기호 모두 보기");
  await expect(line("글과")).toHaveText("**굵은** 글과 [[둘|다른 글]]");
  await page.reload();
  await expect(line("항목")).toHaveText("- 항목 `코드`");
  expect(await readFile(blog.file("jpa/one.md"), "utf8")).toBe(source);
});

test("카테고리를 접으면 다시 열어도 접혀 있고, 검색하면 펼쳐진다", async ({ desk: { page, open } }) => {
  await open("하나");
  const list = page.getByRole("navigation", { name: "글 목록" });
  await list.getByRole("button", { name: "JPA 2" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  expect(await violations(page)).toEqual([]);
  await page.reload();
  await expect(list.getByRole("button", { name: "JPA 2", expanded: false })).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await list.getByRole("searchbox").fill("윈도우");
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list.getByRole("button", { name: "윈도우 글" })).toBeVisible();
  await list.getByRole("searchbox").fill("");
  await list.getByRole("button", { name: "모두 접기" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(0);
  await list.getByRole("button", { name: "모두 펼치기" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(3);
});

test("다시 열면 마지막 글에서 이어 쓴다", async ({ desk: { page, blog, open } }) => {
  await open("하나");
  await page.goto(new URL("/", page.url()).href);
  await expect(page.getByRole("heading", { level: 1, name: "하나" })).toBeVisible();
  await rm(blog.file("jpa/one.md"));
  await page.goto("about:blank");
  await page.goBack();
  await page.evaluate(() => history.replaceState(null, "", "/"));
  await page.reload();
  await expect(page.getByRole("heading", { name: "무엇을 쓸까요?" })).toBeVisible();
  await expect(page.locator(".notice")).toBeEmpty();
});

test("동시에 고친 글은 비교해서 고르고, 버린 쪽도 기록에서 되살린다", async ({ desk: { page, blog, open, type } }) => {
  await open("하나");
  await type("내 문장");
  await writeFile(blog.file("jpa/one.md"), post("하나", "밖에서 고친 본문"));
  await page.getByRole("button", { name: "비교하고 고르기" }).click();
  const dialog = page.getByRole("dialog", { name: "어느 내용을 쓸까요?" });
  await expect(dialog).toContainText("밖에서 고친 본문");
  await expect(dialog).toContainText("내 문장");
  expect(await violations(page)).toEqual([]);
  expect(await readFile(blog.file("jpa/one.md"), "utf8")).toBe(post("하나", "밖에서 고친 본문"));
  await dialog.getByRole("button", { name: "파일의 내용 쓰기" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Markdown 원문" })).toContainText("밖에서 고친 본문");

  await more(page, "저장 기록");
  await expect(page.getByRole("dialog", { name: "저장 기록" })).toContainText("내 문장");
  await page.getByRole("button", { name: "이 기록으로 되돌리기" }).click();
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toBe(`${post("하나")}내 문장`);
});

test("다른 프로그램이 바꾸면 알리고, 바뀌기 전 글로 되돌린다", async ({ desk: { page, blog, open, type } }) => {
  await open("하나");
  await type("마지막 문장");
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toContain("마지막 문장");
  await expect(page.locator(".status-save")).toHaveText("저장됨");
  await writeFile(blog.file("jpa/one.md"), post("하나", "밖에서 고친 본문"));
  const banner = page.getByRole("alert").filter({ hasText: "다른 프로그램이 이 글을 바꿔" });
  await expect(banner).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Markdown 원문" })).toContainText("밖에서 고친 본문");
  await more(page, "저장 기록");
  await expect(page.getByRole("dialog", { name: "저장 기록" })).toContainText("마지막 문장");
  await page.getByRole("button", { name: "닫기", exact: true }).click();

  await banner.getByRole("button", { name: "바뀐 내용 보기" }).click();
  const dialog = page.getByRole("dialog", { name: "다른 프로그램이 바꾼 내용" });
  await expect(dialog).toContainText("마지막 문장");
  expect(await violations(page)).toEqual([]);
  await dialog.getByRole("button", { name: "바뀌기 전으로 되돌리기" }).click();
  await expect(banner).toHaveCount(0);
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toBe(`${post("하나")}마지막 문장`);
});

test("파일이 삭제되면 알리고 다시 만들 수 있다", async ({ desk: { page, blog, open } }) => {
  await open("하나");
  await rm(blog.file("jpa/one.md"));
  await page.getByRole("button", { name: "파일 다시 만들기" }).click();
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8").catch(() => "")).toBe(post("하나"));
});

test("포맷은 바뀔 내용을 보여 준 뒤 적용한다", async ({ desk: { page, blog, open, type } }) => {
  await open("하나");
  await type("\n\n\n끝\n");
  await more(page, "포맷");
  const format = page.getByRole("dialog", { name: "포맷 적용" });
  await expect(format).toContainText("6줄 · 빈 줄 2개 삭제");
  await expect(format).toContainText("다음 내용 · 끝");
  await format.getByRole("button", { name: "적용" }).click();
  await expect.poll(() => readFile(blog.file("jpa/one.md"), "utf8")).toBe(`${post("하나")}\n끝\n`);
});

test("Studio가 꺼져도 쓰던 내용은 화면에 남는다", async ({ desk: { page, studio, open, type } }) => {
  await open("하나");
  await studio.stop();
  await type("아직 저장되지 않은 문장");
  await expect(page.locator(".status-save")).toHaveText("저장 실패");
  await expect(page.getByText("내용은 화면에 남아 있으며")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Markdown 원문" })).toContainText("아직 저장되지 않은 문장");
});

test("목록을 검색하고 초안만 볼 수 있다", async ({ desk: { page } }) => {
  const list = page.getByRole("navigation", { name: "글 목록" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await list.getByRole("button", { name: "초안 1" }).click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await list.getByRole("button", { name: "전체 3" }).click();
  await list.getByRole("searchbox").fill("윈도우");
  await expect(list.getByRole("listitem")).toHaveCount(1);
});

test("늦게 도착한 옛 상태가 새 소식을 덮어쓰지 않는다", async ({ desk }) => {
  const { page, blog, open } = desk;
  await open("하나");
  await expect(page.getByRole("button", { name: "문제 없음" })).toBeVisible();
  let answered = false;
  let deliver = () => {};
  const held = new Promise<void>((resolve) => (deliver = resolve));
  let requests = 0;
  await page.route("**/api/state", async (route) => {
    const response = await route.fetch();
    // The first request loads the page; the second one follows the event stream.
    if ((requests += 1) === 2) {
      answered = true;
      await held;
    }
    await route.fulfill({ response });
  });
  await page.reload();
  await expect.poll(() => answered).toBe(true);
  await writeFile(blog.file("jpa/one.md"), post("하나", "[[없는 글]]"));
  await expect(page.getByRole("button", { name: "발행 막힘 1" })).toBeVisible();
  const late = page.waitForResponse("**/api/state");
  deliver();
  await (await late).finished();
  await page.waitForTimeout(200);
  await expect(page.getByRole("button", { name: "발행 막힘 1" })).toBeVisible({ timeout: 1000 });
});

test("글 목록을 접으면 다시 열어도 접혀 있다", async ({ desk: { page, open } }) => {
  await open("하나");
  const list = page.getByRole("navigation", { name: "글 목록" });
  await page.getByRole("button", { name: "글 목록 접기" }).click();
  await expect(list).toBeHidden();
  expect(await violations(page)).toEqual([]);
  await page.reload();
  await expect(page.getByRole("button", { name: "글 목록 펼치기" })).toBeVisible();
  await expect(list).toBeHidden();
  await page.getByRole("button", { name: "글 목록 펼치기" }).click();
  await expect(list).toBeVisible();
});

test("글 정보에서 빠진 것이 있으면 그 자리를 연다", async ({ desk: { page, blog, open } }) => {
  await open("하나");
  const info = page.getByRole("region", { name: "글 정보" });
  await expect(info.getByRole("button", { name: "글 정보 JPA 2026-12-01 #JPA", expanded: false })).toBeVisible();
  await writeFile(blog.file("jpa/one.md"), post("하나").replace('"설명"', '""'));
  await expect(info).toContainText("비어 있습니다: 설명");
  await expect(info.getByLabel("작성일")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await info.getByLabel("설명").fill("채운 설명");
  await expect(info).not.toContainText("비어 있습니다");
});

test("앱 창을 닫으면 먼저 저장하고, 저장하지 못하면 묻는다", async ({ desk: { page, blog, studio, open, type } }) => {
  await page.addInitScript(() => {
    const host = Object.assign(new EventTarget(), { sent: [] as string[], postMessage(message: string) { this.sent.push(message); } });
    Object.assign(window, { chrome: { webview: host }, host });
  });
  await page.reload();
  const sent = () => page.evaluate(() => (window as unknown as { host: { sent: string[] } }).host.sent);
  const closing = () => page.evaluate(() => (window as unknown as { host: EventTarget }).host.dispatchEvent(new MessageEvent("message", { data: "closing" })));
  expect(await sent()).toEqual([expect.stringMatching(/^theme #[0-9a-f]{6} (dark|light)$/)]);
  await open("하나");
  await type("닫기 직전 문장");
  await closing();
  await expect.poll(async () => (await sent()).at(-1)).toBe("close");
  expect(await readFile(blog.file("jpa/one.md"), "utf8")).toContain("닫기 직전 문장");

  await studio.stop();
  await type("저장할 수 없는 문장");
  await closing();
  const dialog = page.getByRole("dialog", { name: "Studio를 닫을까요?" });
  await expect(dialog).toContainText("저장하지 못한 내용이 있습니다");
  expect((await sent()).at(-1)).toBe("stay");
  await dialog.getByRole("button", { name: "닫기" }).click();
  expect((await sent()).at(-1)).toBe("close");
});

test("줄 번호는 본문부터 세고, 미니맵으로 글의 다른 곳에 간다", async ({ desk: { page, blog, open } }) => {
  await writeFile(blog.file("jpa/one.md"), post("하나", Array.from({ length: 300 }, (_, index) => `문단 ${index + 1}`).join("\n\n")));
  await open("하나");
  const numbers = page.locator(".sheet .cm-lineNumbers .cm-gutterElement:visible");
  await expect(numbers.filter({ hasText: /^\d+$/ }).first()).toHaveText("1");
  await more(page, "글 정보 원문 보기");
  await expect(page.locator(".sheet .cm-line").first()).toHaveText("---");
  await more(page, "글 정보 원문 숨기기");

  const map = page.locator(".minimap");
  const sheet = page.locator(".sheet");
  await expect(map).toBeHidden();
  await more(page, "미니맵 보기");
  await expect(map).toBeVisible();
  const box = (await map.boundingBox())!;
  const top = () => sheet.evaluate((element) => element.scrollTop);
  await page.mouse.move(box.x + 50, box.y + box.height - 40);
  await page.mouse.down();
  await expect.poll(top).toBeGreaterThan(3000);
  const jumped = await top();
  await page.mouse.move(box.x + 50, box.y + 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(top).toBeLessThan(jumped - 2000);
  const before = await top();
  await page.mouse.wheel(0, 300);
  await expect.poll(top).toBeGreaterThan(before + 200);

  await more(page, "미니맵 숨기기");
  await expect(map).toHaveCount(0);
  await more(page, "미니맵 보기");
  await expect(map).toBeVisible();
  // Too narrow for both: the text wins.
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(map).toBeHidden();
});

test("작업 영역에 맞춰 분할 방향을 바꾸고 방향별 비율을 복원한다", async ({ desk: { page, open } }) => {
  await open("하나");
  const seam = page.locator(".desk").getByRole("separator");
  const ratio = (value: number) => expect(seam).toHaveAttribute("aria-valuenow", String(value));
  await expect(seam).toHaveAttribute("aria-orientation", "vertical");
  await seam.press("Shift+ArrowRight");
  await ratio(60);
  await page.setViewportSize({ width: 960, height: 900 });
  await expect(seam).toHaveAttribute("aria-orientation", "horizontal");
  await seam.press("ArrowDown");
  await ratio(52);
  const box = (await seam.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const desk = (await page.locator(".desk").boundingBox())!;
  const targetY = y + (desk.height - box.height) * 0.1;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, targetY);
  await ratio(62);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await ratio(52);
  // Escape restores the divider, but the pointer is still over the preview.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, targetY);
  await page.mouse.up();
  await ratio(62);
  await page.reload();
  await ratio(62);
  await page.keyboard.press("Alt+1");
  await expect(seam).toHaveAttribute("aria-orientation", "vertical");
  await ratio(60);
  await seam.dblclick();
  await ratio(50);
  await page.keyboard.press("Alt+1");
  await ratio(62);
  await page.keyboard.press("Alt+2");
  await expect(seam).toHaveCount(0);
  await page.keyboard.press("Alt+2");
  await ratio(62);
  await page.setViewportSize({ width: 720, height: 420 });
  await seam.press("ArrowUp");
  await ratio(60);
});

test("집중 모드에서 줄바꿈이 달라져도 읽던 문단과 복귀 위치를 유지한다", async ({ desk: { page, blog, open } }) => {
  const body = Array.from({ length: 80 }, (_, i) => `문단 ${i} ` + "긴 문단의 읽기 위치를 확인합니다. ".repeat(6)).join("\n\n");
  await writeFile(blog.file("jpa/one.md"), post("하나", body));
  await open("하나");
  const sheet = page.locator(".sheet");
  const top = () => sheet.evaluate((el) => {
    const { top: edge, bottom } = el.getBoundingClientRect();
    const line = [...el.querySelectorAll(".cm-line")].find((item) => {
      const rect = item.getBoundingClientRect();
      return rect.bottom > edge && rect.top < bottom;
    });
    // CodeMirror can still be rendering the new viewport after a scroll.
    if (!line) return null;
    return { text: line.textContent, offset: Math.round(line.getBoundingClientRect().top - edge) };
  });
  await sheet.evaluate((el) => { el.scrollTop = 2300; });
  let before!: NonNullable<Awaited<ReturnType<typeof top>>>;
  await expect.poll(async () => {
    const position = await top();
    if (position) before = position;
    return position?.text ?? "";
  }).toMatch(/^문단 \d+ /);
  await page.keyboard.press("Alt+3");
  await expect(page.getByRole("button", { name: /집중 모드 종료/ })).toBeVisible();
  await expect.poll(async () => (await top())?.text).toBe(before.text);
  await page.getByRole("button", { name: /집중 모드 종료/ }).click();
  await expect.poll(top).toEqual(before);
});

test("사이드바 너비를 기억하고 집중 모드에서 편집 화면을 복원한다", async ({ desk: { page, open, type } }) => {
  await open("하나");
  const sidebar = page.getByRole("separator", { name: "글 목록 너비" });
  const split = page.locator(".desk .seam");
  const box = (await sidebar.boundingBox())!;
  await page.mouse.move(box.x + 6, 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 106, 300);
  await page.mouse.up();
  await expect(sidebar).toHaveAttribute("aria-valuenow", "368");
  await page.reload();
  await expect(sidebar).toHaveAttribute("aria-valuenow", "368");
  await split.press("Shift+ArrowRight");
  await more(page, "미니맵 보기");
  await type("집중 모드");
  await page.keyboard.press("Alt+3");
  await expect(page.locator(".posts, .tabs, .preview, .minimap").filter({ visible: true })).toHaveCount(0);
  await expect(page.locator(".status-save")).toBeVisible();
  await expect(page.locator(".status-letters")).toBeVisible();
  await page.keyboard.type("에서 입력");
  await page.getByRole("button", { name: /집중 모드 종료/ }).click();
  await expect(page.locator(".sheet .cm-content")).toContainText("집중 모드에서 입력");
  await expect(sidebar).toHaveAttribute("aria-valuenow", "368");
  await expect(split).toHaveAttribute("aria-valuenow", "60");
  await expect(page.locator(".minimap")).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect(page.locator(".sheet .cm-content")).not.toContainText("에서 입력");
  await sidebar.dblclick();
  await expect(sidebar).toHaveAttribute("aria-valuenow", "268");
  await page.setViewportSize({ width: 1200, height: 900 });
  await sidebar.press("Shift+ArrowRight");
  await sidebar.press("Shift+ArrowRight");
  await expect(split).toHaveAttribute("aria-orientation", "horizontal");
});

test("자동 미니맵은 편집 공간을 따르고 현재 글을 목록에서 다시 찾는다", async ({ desk: { page, open } }) => {
  await open("하나");
  const map = page.locator(".minimap");
  await expect(map).toBeHidden();
  await page.keyboard.press("Alt+2");
  await expect(map).toBeVisible();
  await page.keyboard.press("Alt+2");
  await expect(map).toBeHidden();
  await page.getByLabel("글 검색").fill("둘");
  await page.getByRole("button", { name: "현재 글 찾기" }).click();
  await expect(page.locator(".post[aria-current]")).toBeFocused();
  await expect(page.getByLabel("글 검색")).toHaveValue("");
});

test("어두운 화면에서 본문과 탐색 영역, 현재 글을 구분할 수 있다", async ({ desk: { page, open } }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open("하나");
  await page.mouse.move(0, 0);
  const colors = (selector: string) => page.locator(selector).first().evaluate((element) => getComputedStyle(element).color);
  await expect.poll(() => colors(".sheet .cm-line >> text=본문입니다")).toBe("rgb(255, 255, 255)");
  await expect.poll(() => colors(".stage article p")).toBe("rgb(255, 255, 255)");
  await expect(page.locator(".posts")).toHaveCSS("background-color", "rgb(24, 24, 24)");
  await expect(page.locator(".post[aria-current]")).toHaveCSS("background-color", "rgb(48, 48, 48)");
  await expect(page.locator(".tabs")).toHaveCSS("background-color", "rgb(10, 10, 10)");
  await expect(page.locator('.tab[data-current="true"]')).toHaveCSS("background-color", "rgb(41, 41, 41)");
  expect(await violations(page)).toEqual([]);
});
