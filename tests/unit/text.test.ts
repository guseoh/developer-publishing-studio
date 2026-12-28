import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, restoreFormat, toEditorText } from "../../src/server/text.ts";

const cases: Record<string, string> = {
  LF: "a\nb\n",
  CRLF: "a\r\nb\r\n",
  BOM: "\uFEFFa\r\nb",
  "마지막 줄바꿈 없음": "a\nb",
  "섞인 줄바꿈": "a\r\nb\nc\r\nd\n\ne",
  "빈 파일": "",
  "줄 끝 공백": "a  \n\tb \r\n"
};

for (const [name, raw] of Object.entries(cases)) {
  test(`${name}: 고치지 않으면 바이트가 같다`, () => {
    assert.equal(restoreFormat(raw, toEditorText(raw)), raw);
  });
}

test("고친 줄만 바뀌고 다른 줄의 줄바꿈은 그대로다", () => {
  assert.equal(restoreFormat("a\r\nb\nc\r\nd\r\n", "a\nB\nc\nx\nd\n"), "a\r\nB\r\nc\r\nx\r\nd\r\n");
  assert.equal(restoreFormat("a\nb\r\nc\r\nd\ne\r\n", "a\nb\nC\nd\ne\n"), "a\nb\r\nC\r\nd\ne\r\n");
});

test("CRLF 파일에 추가한 줄도 CRLF다", () => {
  assert.equal(restoreFormat("\uFEFFa\r\n", "a\nb\n"), "\uFEFFa\r\nb\r\n");
});

test("무작위로 고쳐도 편집한 내용은 정확히 저장된다", () => {
  let seed = 7;
  const random = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
  for (let round = 0; round < 5000; round += 1) {
    const raw = Array.from({ length: random(8) }, () => "ab한".slice(0, random(4)) + ["\n", "\r\n", "\r"][random(3)]).join("") + "z".repeat(random(2));
    const lines = toEditorText(raw).split("\n");
    for (let edit = random(3); edit > 0; edit -= 1) lines.splice(random(lines.length + 1), random(2), "new");
    const edited = lines.join("\n");
    assert.equal(toEditorText(restoreFormat(raw, edited)), edited);
  }
});

test("UTF-8이 아닌 파일은 열지 않는다", () => {
  assert.throws(() => decode(Buffer.from([0xb0, 0xa1])), /UTF-8이 아닌/);
});
