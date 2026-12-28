import assert from "node:assert/strict";
import { test } from "node:test";
import type { PostSummary } from "../../src/shared/types.ts";
import { imageTargets, linkTargets, suggestImageName, toFileName, toSlug } from "../../src/web/names.ts";
import { findShortcut, SHORTCUTS } from "../../src/web/shortcuts.ts";

const heading = (line: number, text: string) => ({ line, text, depth: 2, id: "" });
const entry = (path: string, title: string): PostSummary => ({ path, title, category: "", date: "", draft: false, tags: [], infoLines: 0 });

test("이미지 이름은 글 이름과 가까운 제목으로 만들고 겹치면 번호를 붙인다", () => {
  const headings = [heading(3, "1. 1차 캐시란?"), heading(9, "`flush()` 시점")];
  assert.equal(suggestImageName("jpa/persistence-context.md", headings, 5, []), "persistence-context-1-1차-캐시란");
  assert.equal(suggestImageName("jpa/persistence-context.md", headings, 1, []), "persistence-context");
  assert.equal(suggestImageName("jpa/a.md", headings, 9, ["jpa/a-flush-시점.png", "jpa/A-flush-시점-2.jpg", "db/a-flush-시점-3.png"]), "a-flush-시점-3");
  const long = suggestImageName("jpa/a.md", [heading(1, "아주 긴 제목 ".repeat(20))], 1, []);
  assert.ok(long.length <= 50 && !long.endsWith("-"));
});

test("파일 이름과 주소에 쓸 수 없는 글자를 뺀다", () => {
  assert.equal(toFileName("  캐시 구조 (1).png "), "캐시-구조-1png-");
  assert.equal(toFileName("../../x"), "x");
  assert.equal(toSlug("Spring Security: 기초 & 인증!"), "spring-security-기초-인증");
});

test("제목으로 찾을 수 없는 글은 주소로 연결한다", () => {
  const posts = [entry("a/one.md", "하나"), entry("a/same.md", "같은 제목"), entry("b/same.md", "같은 제목"), entry("c/pipe.md", "A | B"), entry("d/none.md", "C#")];
  const targets = linkTargets(posts, "a/one.md", { "a/same.md": "/blog/a/same/", "b/same.md": "/blog/custom/", "c/pipe.md": "/blog/c/pipe/" });
  assert.deepEqual(targets.map((target) => target.insert), ["a/same", "custom", "c/pipe", "d/none"]);
  assert.deepEqual(linkTargets(posts, null, {})[0], { title: "하나", path: "a/one.md", insert: "하나" });
});

test("같은 폴더의 이미지는 이름만 쓴다", () => {
  assert.deepEqual(imageTargets(["a/x.png", "a/b/y.png"], "a/one.md"), [{ name: "x.png", near: true }, { name: "a/b/y.png", near: false }]);
});

test("단축키는 입력된 글자가 아니라 키의 위치로 찾고 서로 겹치지 않는다", () => {
  const press = (code: string, keys = {}) => findShortcut({ code, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...keys })?.id;
  assert.equal(press("KeyE"), "inline");
  assert.equal(press("KeyE", { altKey: true }), "codeblock");
  assert.equal(press("KeyE", { ctrlKey: false }), undefined);
  assert.equal(press("KeyC"), undefined);
  assert.equal(press("Digit1", { ctrlKey: false, altKey: true }), "list");
  assert.equal(press("Digit2", { ctrlKey: false, altKey: true }), "preview");
  // AltGr reports Ctrl and Alt together.
  assert.equal(press("Digit1", { altKey: true }), undefined);
  for (const entry of SHORTCUTS) assert.equal(press(entry.code, { ctrlKey: entry.ctrl ?? true, altKey: Boolean(entry.alt), shiftKey: Boolean(entry.shift) }), entry.id);
});
