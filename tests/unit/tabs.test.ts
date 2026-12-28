import assert from "node:assert/strict";
import { test } from "node:test";
import { neighbour, stepTab, withTab } from "../../src/web/tabs.ts";

test("새 탭은 보던 탭 오른쪽에 열고, 이미 열린 글은 그대로 둔다", () => {
  assert.deepEqual(withTab(["a", "b"], "c", "a"), ["a", "c", "b"]);
  assert.deepEqual(withTab(["a", "b"], "c", null), ["a", "b", "c"]);
  assert.deepEqual(withTab(["a", "b"], "c", "없음"), ["a", "b", "c"]);
  assert.deepEqual(withTab(["a", "b"], "b", "a"), ["a", "b"]);
});

test("탭을 닫으면 오른쪽, 없으면 왼쪽 탭으로 간다", () => {
  assert.deepEqual(["a", "b", "c"].map((path) => neighbour(["a", "b", "c"], path)), ["b", "c", "b"]);
  assert.equal(neighbour(["a"], "a"), null);
});

test("탭을 끝까지 넘기면 처음으로 돌아온다", () => {
  assert.deepEqual([stepTab(["a", "b", "c"], "c", 1), stepTab(["a", "b", "c"], "a", -1), stepTab(["a", "b"], "a", 1)], ["a", "c", "b"]);
  assert.deepEqual([stepTab([], null, 1), stepTab(["a", "b"], null, 1), stepTab(["a", "b"], null, -1), stepTab(["a"], "a", 1)], [null, "a", "b", "a"]);
});
