import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { baseExtensions } from "../../src/web/editor.ts";
import { buildMarks } from "../../src/web/live-marks.ts";

/** What is left on screen. "•" stands for a drawn bullet. */
function visible(doc: string, cursor?: number): string {
  let state = EditorState.create({ doc, extensions: baseExtensions, selection: { anchor: cursor ?? 0 } });
  const tree = ensureSyntaxTree(state, doc.length, 5000);
  assert.ok(tree, "문서 전체를 파싱하지 못했습니다.");
  // Apply the completed parser tree to the immutable EditorState.
  state = state.update({}).state;
  assert.equal(syntaxTree(state).length, doc.length);
  let result = "";
  let end = 0;
  buildMarks(state, [{ from: 0, to: doc.length }], cursor !== undefined).between(0, doc.length, (from, to, value) => {
    if (from === to || value.spec.class) return;
    result += doc.slice(end, Math.max(end, from)) + (value.spec.widget ? "•" : "");
    end = Math.max(end, to);
  });
  return result + doc.slice(end);
}

test("쓰지 않는 줄의 기호를 숨긴다", () => {
  for (const [source, shown] of [
    ["## 제목", "제목"], ["## 제목 ##", "제목 ##"], ["## ", "## "], ["**굵게** *기울임* ~~취소~~ `코드`", "굵게 기울임 취소 코드"],
    ["[글](https://a.b/c_d \"말\") 뒤", "글 뒤"], ["[](https://a.b)", "[](https://a.b)"], ["[[글 하나]] [[jpa/one|하나]]", "글 하나 하나"],
    ["- 가\n  * 나\n1. 다", "• 가\n  • 나\n1. 다"], ["- [ ] 할 일", "- [ ] 할 일"], ["> 인용\n>> 두 번", "인용\n두 번"], ["> [!TIP]- 제목\n> **본문**", "[!TIP]- 제목\n본문"], ["\\*별\\*", "*별*"]
  ] as const) assert.equal(visible(source), shown, source);
});

test("그대로 보여야 하는 문법은 숨기지 않는다", () => {
  for (const source of ["```java\n## 제목 **굵게** [[글]]\n```", "`[[글]]`".replaceAll("`", "``"), "![그림](a.png)", "![[a.png|설명|300]]", "| **가** | 나 |\n|---|---|\n| 1 | 2 |", "제목\n===", "a * b * c", "<div>**가**</div>", "---\ntitle: \"**가**\"\n---"]) {
    assert.equal(visible(source), source.startsWith("``[[") ? "[[글]]" : source, source);
  }
});

test("커서가 있는 줄은 원문 그대로 보인다", () => {
  const source = "**가**\n**나**\n**다**";
  assert.equal(visible(source, source.indexOf("나")), "가\n**나**\n다");
  assert.equal(visible(source, 0), "**가**\n나\n다");
});

test("긴 문서도 파싱이 끝난 상태로 목록 기호를 검증한다", () => {
  const item = "- 가\n  * 나\n1. 다\n\n";
  assert.equal(visible(item.repeat(1200)).match(/•/g)?.length, 2400);
});
