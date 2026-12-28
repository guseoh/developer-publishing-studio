import assert from "node:assert/strict";
import { test } from "node:test";
import { fits, readInfo, setField, type Value } from "../../src/shared/frontmatter.ts";

const order = ["title", "description", "date", "updated", "category", "tags", "series", "chapter", "summary", "testedWith", "draft"];
const source = `---
title: "제목: 하나"  # 제목 설명
description: '작은''따옴표'
date: 2026-12-01
category: JPA
tags:
    - JPA   # 첫 태그
    - "Spring Boot"

    - Hibernate
testedWith:
  Java: "21"
  Spring Boot: "3.5"
draft: true
# 남아야 하는 주석
---

## 본문
tags: 본문은 그대로
---
`;

function changed(key: string, value: Value, date = false): string[] {
  const before = source.split("\n");
  const after = setField(source, key, value, { order, date }).split("\n");
  const removed = before.filter((line) => !after.includes(line)).map((line) => `-${line}`);
  return [...removed, ...after.filter((line) => !before.includes(line)).map((line) => `+${line}`)];
}

test("값 하나를 바꾸면 그 줄만 바뀌고 따옴표와 주석이 남는다", () => {
  assert.deepEqual(changed("title", '새 "제목"'), ['-title: "제목: 하나"  # 제목 설명', '+title: "새 \\"제목\\""  # 제목 설명']);
  assert.deepEqual(changed("description", "it's"), ["-description: '작은''따옴표'", "+description: 'it''s'"]);
  assert.deepEqual(changed("date", "2026-12-05", true), ["-date: 2026-12-01", "+date: 2026-12-05"]);
  assert.deepEqual(changed("category", "Spring"), ["-category: JPA", "+category: Spring"]);
  assert.deepEqual(changed("category", "Spring: 기초"), ["-category: JPA", '+category: "Spring: 기초"']);
  assert.equal(setField(source, "category", "JPA"), source);
});

test("다른 형식으로 읽힐 수 있는 글자는 따옴표로 감싼다", () => {
  for (const value of ["2026-12-01", "123", "true", "yes", "1:30", "- a", "#태그", "@user", "null", "0x1F", "a: b", "끝 #주석", "<<", ""]) {
    assert.deepEqual(changed("category", value).at(-1), `+category: ${JSON.stringify(value)}`);
  }
});

test("목록은 바뀐 항목만 고친다", () => {
  assert.deepEqual(changed("tags", ["JPA", "Spring Boot", "Hibernate", "새 태그"]), ["+    - 새 태그"]);
  assert.deepEqual(changed("tags", ["JPA", "Hibernate"]), ['-    - "Spring Boot"']);
  assert.deepEqual(changed("tags", ["JPA", "Spring", "Hibernate"]), ['-    - "Spring Boot"', '+    - "Spring"']);
  assert.deepEqual(changed("tags", ["앞", "JPA", "Spring Boot", "Hibernate"]), ["+    - 앞"]);
  assert.match(setField(source, "tags", []), /^tags: \[\]$/m);
  assert.match(setField(setField(source, "tags", []), "tags", ["다시"]), /^tags:\n {2}- 다시\ntestedWith:$/m);
  assert.match(setField('---\ntags: [a, "b"]\nx: 1\n---\n', "tags", ["a", "c"]), /^tags:\n {2}- a\n {2}- c\nx: 1$/m);
});

test("없던 항목은 정해진 순서에 넣고, 지우면 줄이 사라진다", () => {
  assert.match(setField(source, "updated", "2026-12-06", { order, date: true }), /^date: 2026-12-01\nupdated: 2026-12-06\ncategory: JPA$/m);
  assert.match(setField(source, "series", "jpa-basics", { order }), /- Hibernate\nseries: jpa-basics\ntestedWith:$/m);
  assert.match(setField(source, "summary", ["첫째", "둘째: 셋"], { order }), /- Hibernate\nsummary:\n {2}- 첫째\n {2}- "둘째: 셋"\ntestedWith:$/m);
  assert.deepEqual(changed("draft", undefined), ["-draft: true"]);
  assert.equal(setField(setField(source, "chapter", 2, { order }), "chapter", undefined), source);
  assert.equal(setField(source, "slug", undefined), source);
});

test("검증 환경은 고친 값만 바꾼다", () => {
  assert.deepEqual(changed("testedWith", { Java: "25", "Spring Boot": "3.5" }), ['-  Java: "21"', '+  Java: "25"']);
  assert.match(setField(source, "testedWith", { Java: "21", PostgreSQL: "17" }), /^testedWith:\n {2}Java: "21"\n {2}PostgreSQL: "17"\ndraft: true$/m);
  assert.doesNotMatch(setField(source, "testedWith", undefined), /testedWith|Spring Boot: /);
});

test("빈 값과 여러 줄 값도 다른 줄을 건드리지 않는다", () => {
  const empty = "---\ntitle:\ntags:\nsummary: |\n  첫 줄\n  둘째 줄\ndraft: true\n---\n본문\n";
  assert.equal(setField(empty, "title", "제목"), empty.replace("title:", "title: 제목"));
  assert.equal(setField(empty, "title", "2026-12-01", { date: true }), empty.replace("title:", "title: 2026-12-01"));
  assert.equal(setField(empty, "tags", ["a"]), empty.replace("tags:", "tags:\n  - a"));
  assert.equal(setField(empty, "summary", undefined), empty.replace("summary: |\n  첫 줄\n  둘째 줄\n", ""));
  assert.equal(setField("---\ntitle: a\n---", "draft", true), "---\ntitle: a\ndraft: true\n---");
});

test("해석할 수 없는 글 정보는 잠근다", () => {
  assert.match(readInfo("본문만").locked ?? "", /글 정보/);
  assert.match(readInfo('---\ntitle: "닫지 않음\n---\n').locked ?? "", /YAML/);
  assert.match(readInfo("---\na: 1\na: 2\n---\n").locked ?? "", /YAML/);
  assert.match(readInfo("---\n---\n").locked ?? "", /항목/);
  assert.throws(() => setField("---\nbase: &a x\ntitle: *a\n---\n", "base", "y"), /원문/);
});

test("폼이 표현할 수 없는 값은 알아낸다", () => {
  assert.ok(fits("한 줄", "text") && fits(undefined, "list") && fits(["a"], "list") && fits({ Java: "21" }, "map"));
  assert.ok(!fits("a\nb", "text") && !fits("2026-12-01T10:00", "date") && !fits([["a"]], "list") && !fits({ a: { b: 1 } }, "map") && !fits("a", "list"));
});
