import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, emphasize, leaveQuote, nestingWidth, placeImage, type Plan, quote, type Range, wrap } from "../../src/web/edits.ts";

const sel = (anchor: number, head = anchor): Range => ({ anchor, head });
function check(source: string, plan: Plan, expected: string, selections?: Range[]) {
  assert.equal(apply(source, plan.edits), expected);
  if (selections) assert.deepEqual(plan.selections, selections);
}

// The cases below come from the blog's edits.test.cjs, so both editors behave the same.
test("Ctrl+X with caret and repeated nesting",()=>{
  check("text",quote("text",[sel(0)]),"> text",[sel(2)]);
  check("> text",quote("> text",[sel(0)]),"> > text",[sel(0)]);
  check("> [!more]- 상세",quote("> [!more]- 상세",[sel(4)]),"> > [!more]- 상세",[sel(6)]);
});
test("Ctrl+X preserves selection direction, blank lines, CRLF, next-line endpoint",()=>{
  const text="a\r\n\r\nb";
  check(text,quote(text,[sel(6,0)]),"> a\r\n> \r\n> b",[sel(12,0)]);
  check("a\nb",quote("a\nb",[sel(0,2)]),"> a\n> b",[sel(0,6)]);
});
test("multiple cursors on one line not double applied; removal strips one level",()=>{
  check("abc",quote("abc",[sel(1),sel(2)]),"> abc",[sel(3),sel(4)]);
  check("> > a\n> [!more]- b",quote("> > a\n> [!more]- b",[sel(0,17)],true),"> a\n[!more]- b");
});
test("inline code wraps selected text, toggles selected delimiters and empty caret",()=>{
  check("abc",wrap("abc",[sel(0,3)],"inline"),"`abc`",[sel(1,4)]);
  check("`abc`",wrap("`abc`",[sel(1,4)],"inline"),"abc",[sel(0,3)]);
  check("abc",wrap("abc",[sel(1)],"inline"),"a``bc",[sel(2)]);
  check("a`b",wrap("a`b",[sel(0,3)],"inline"),"``a`b``");
});
test("fence preserves full selected lines, handles nested fences, and CRLF",()=>{
  check("abc\r\nnext",wrap("abc\r\nnext",[sel(0,5)],"codeblock","\r\n"),"```\r\nabc\r\n```\r\nnext");
  check("```",wrap("```",[sel(0,3)],"codeblock"),"````\n```\n````");
});
test("details template and More callout",()=>{
  check("",wrap("",[sel(0)],"details"),"<details>\n<summary></summary>\n\n\n\n</details>\n\n");
  check("a\nb",wrap("a\nb",[sel(0,3)],"more"),"> [!more]- 상세 설명\n> a\n> b");
});
test("overlap is rejected without destructive edits",()=>{
  assert.throws(()=>wrap("abc",[sel(0,2),sel(1,3)],"inline"),/겹칩니다/);
});

test("bold and italic toggle around the selection", () => {
  check("a word b", emphasize("a word b", [sel(2, 6)], "**"), "a **word** b", [sel(4, 8)]);
  check("a **word** b", emphasize("a **word** b", [sel(4, 8)], "**"), "a word b", [sel(2, 6)]);
  check("a **word** b", emphasize("a **word** b", [sel(2, 10)], "**"), "a word b", [sel(2, 6)]);
  check("**word**", emphasize("**word**", [sel(2, 6)], "*"), "***word***", [sel(3, 7)]);
  check("***word***", emphasize("***word***", [sel(3, 7)], "*"), "**word**", [sel(2, 6)]);
  check("***word***", emphasize("***word***", [sel(3, 7)], "**"), "*word*", [sel(1, 5)]);
  check("a word  b", emphasize("a word  b", [sel(8, 2)], "**"), "a **word**  b", [sel(8, 4)]);
  check("ab", emphasize("ab", [sel(1)], "**"), "a****b", [sel(3)]);
  assert.throws(() => emphasize("a\n\nb", [sel(0, 4)], "**"), /한 문단/);
});

test("Tab nests a list item under the marker above it", () => {
  assert.equal(nestingWidth("- b", "- a"), 2);
  assert.equal(nestingWidth("2. b", "1. a"), 3);
  assert.equal(nestingWidth("- b", "10. a"), 4);
  assert.equal(nestingWidth("- b", "   - a"), 5);
  assert.equal(nestingWidth("   - b", "1. a"), 2);
  assert.equal(nestingWidth("text", "1. a"), 2);
});

test("Enter on an empty quote line leaves one level with a blank line", () => {
  assert.equal(leaveQuote("> "), "\n");
  assert.equal(leaveQuote(">"), "\n");
  assert.equal(leaveQuote("> > "), ">\n> ");
  assert.equal(leaveQuote("> a"), null);
  assert.equal(leaveQuote(""), null);
});

test("an image does not join a heading or a sentence", () => {
  assert.equal(placeImage("![a](a.png)", "", ""), "![a](a.png)");
  assert.equal(placeImage("![a](a.png)", "", "## 제목"), "![a](a.png)\n\n");
  assert.equal(placeImage("![a](a.png)", "문장이다.", ""), "\n\n![a](a.png)");
  for (const before of ["- ", "- 항목", "> 인용", "1. 순서", "| 표"]) assert.equal(placeImage("![a](a.png)", before, ""), "![a](a.png)");
  assert.equal(placeImage("![a](a.png)", "문장 ", " 중간"), "![a](a.png)");
});
