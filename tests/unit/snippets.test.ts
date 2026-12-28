import assert from "node:assert/strict";
import { test } from "node:test";
import { snippet } from "@codemirror/autocomplete";
import { EditorState, type Transaction } from "@codemirror/state";
import { toTemplate } from "../../src/web/snippets.ts";

const now = new Date(2026, 2, 5, 7, 8, 9);

/** The text CodeMirror really inserts for a VS Code snippet. */
function insert(body: string): string {
  const template = toTemplate(body, now);
  assert.ok(template, body);
  let state = EditorState.create({ doc: "" });
  const view = { get state() { return state; }, dispatch: (transaction: Transaction) => { state = transaction.state; } };
  snippet(template.text)(view as never, null, 0, 0);
  return state.doc.toString();
}

test("탭 위치, 기본값, 선택 목록, 날짜를 옮긴다", () => {
  assert.equal(insert("> [!${1|NOTE,TIP|}] ${2:제목}\n> ${0}"), "> [!NOTE] 제목\n> ");
  assert.equal(insert("date: ${CURRENT_YEAR}-${CURRENT_MONTH}-$CURRENT_DATE"), "date: 2026-03-05");
  assert.equal(insert("```json\n{\n  \"${1:key}\": \"${2:value}\"\n}\n```\n${0}"), "```json\n{\n  \"key\": \"value\"\n}\n```\n");
  assert.equal(insert("<summary>$1</summary>$0"), "<summary></summary>");
  assert.deepEqual(toTemplate("a {\n> [!${1|tip,note|}]${2|-,+|}", now)?.choices, [{ line: 1, column: 4, options: ["tip", "note"] }, { line: 1, column: 8, options: ["-", "+"] }]);
});

test("중괄호와 특수 문자를 그대로 넣는다", () => {
  for (const text of ["#{a}", "{b}", "{light-bg}", "값 5$ 이하", "## 제목 #1", "a } b { c"]) assert.equal(insert(text), text);
  assert.equal(insert("\\$HOME \\\\ \\}"), "$HOME \\ }");
});

test("지원하지 않는 문법은 넣지 않는다", () => {
  for (const body of ["${1:${2:중첩}}", "${TM_SELECTED_TEXT}", "${1/(.*)/$1/}", "$UNKNOWN"]) assert.equal(toTemplate(body, now), null, body);
});
