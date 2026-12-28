import assert from "node:assert/strict";
import { test } from "node:test";
import { Text } from "@codemirror/state";
import { infoLines, lineLabel } from "../../src/shared/lines.ts";
import { infoEnd } from "../../src/web/hidden-info.ts";
import { layoutMap, lineAt, rowAt } from "../../src/web/minimap.ts";

test("글 정보의 줄 수는 화면에서 숨기는 줄과 같다", () => {
  for (const source of ["---\na: 1\n---\n\n본문", "---\n---\n", "---\na: 1\n---", "본문\n---\n---\n", "---\na: 1\n본문", "--- \na: 1\n--- \n본문", "", "---\na: '---'\nb: 2\n---\n\n---\n"]) {
    const doc = Text.of(source.split("\n"));
    const end = infoEnd(doc);
    assert.equal(infoLines(source), end ? doc.lineAt(end).number : 0, JSON.stringify(source));
  }
  assert.deepEqual([lineLabel(12, 11), lineLabel(3, 11), lineLabel(3)], ["1줄", "글 정보", "3줄"]);
});

test("미니맵은 줄을 종류별로 나누고 긴 줄을 접는다", () => {
  const { rows, starts } = layoutMap(["---", "---", "## 제목", "가".repeat(50), "````md", "## 코드 안", "```", "````", "> 인용", "![그림](a.png)", "끝"], 2);
  assert.deepEqual(rows.map((row) => row.kind), ["heading", "text", "text", "code", "code", "code", "code", "quote", "image", "text"]);
  assert.deepEqual(rows.slice(1, 3).map((row) => row.text.length), [48, 2]);
  assert.deepEqual(starts, [0, 1, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("미니맵의 자리와 줄 번호를 서로 바꾼다", () => {
  const layout = layoutMap(["---", "---", "하나", "가".repeat(100), "셋"], 2);
  assert.deepEqual([1, 3, 4, 4.5, 5, 6, 99].map((line) => rowAt(layout, line)), [0, 0, 1, 2.5, 4, 5, 5]);
  assert.deepEqual([-3, 0, 1, 3.9, 4, 50].map((row) => lineAt(layout, row)), [3, 3, 4, 4, 5, 5]);
});
