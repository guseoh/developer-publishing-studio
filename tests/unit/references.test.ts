import assert from "node:assert/strict";
import { test } from "node:test";
import { FileIndex, findReferences, renameReferences } from "../../src/server/references.ts";

const source = `---
title: "글"
cover: "cover image.png"
testedWith:
  docs: https://docs.example.com/x
---

![a](<스크린샷 1 a.png> "caption: 설명") ![b](../x/a%20b.png?v=1#f) [원본](big.png) [밖](https://e.com/a_(b))
<https://x.com/z> https://bare.com/q. ![[a\\_b.png|c|200]] \`![[no.png]]\` \`![x](no.png)\`

[ref]: https://ref.com "t"

<p><img alt="h" src="h.png"> <a href='https://html.com/?a=1&amp;b=2'>t</a></p>

줄 안의 <img src="i.png"> <!-- <img src="no.png"> ![[no.png]] -->

> ![[q.png]]

\`\`\`image-grid
columns: 2
![[g.png|cap]]
\`\`\`

\`\`\`cardlink
url: "https://card.com/a"
\`\`\`

\`\`\`md
![[no.png]] https://no.com
\`\`\`

::link-mention{title="x" url="https://mention.com/a"}

| 그림 | 주소 |
|---|---|
| ![[t.png\\|200]] | https://table.com |
`;

test("글이 가리키는 이미지와 주소를 코드와 주석을 빼고 모두 찾는다", () => {
  const found = findReferences(source);
  assert.deepEqual(found.map(({ kind, target, line }) => `${line} ${kind} ${target}`), [
    "3 image cover image.png", "5 link https://docs.example.com/x",
    "8 image 스크린샷 1 a.png", "8 image ../x/a%20b.png?v=1#f", "8 link big.png", "8 link https://e.com/a_(b)",
    "9 link https://x.com/z", "9 link https://bare.com/q", "9 wiki a_b.png",
    "11 link https://ref.com", "13 image h.png", "13 link https://html.com/?a=1&b=2", "15 image i.png",
    "17 wiki q.png", "21 wiki g.png", "25 link https://card.com/a", "32 link https://mention.com/a", "36 wiki t.png", "36 link https://table.com"
  ]);
  assert.equal(source.slice(found[2]!.from, found[2]!.to), "<스크린샷 1 a.png>");
  assert.deepEqual(findReferences(""), []);
});

test("블로그와 같은 규칙으로 파일을 찾는다", () => {
  const files = new FileIndex(["jpa/a b.png", "jpa/image.png", "db/image.png", "db/only.png", "db/deep/only2.png", "jpa/가.png".normalize("NFD"), "jpa/one.md"]);
  const at = (kind: "image" | "wiki", target: string) => files.resolve({ kind, target }, "jpa/one.md");
  assert.equal(at("image", "a%20b.png?x=1#y"), "jpa/a b.png");
  assert.equal(at("image", "./image.png"), "jpa/image.png");
  assert.equal(at("image", "../db/image.png"), "db/image.png");
  assert.equal(at("image", "only.png"), null);
  assert.equal(at("image", "가.png"), "jpa/가.png".normalize("NFD"));
  for (const outside of ["https://e.com/image.png", "/image.png", "#image.png", "../../image.png", "%E0%A4%A.png", ""]) assert.equal(at("image", outside), null, outside);
  assert.equal(at("wiki", "image.png"), "jpa/image.png");
  assert.equal(at("wiki", "only.png"), "db/only.png");
  assert.equal(at("wiki", "deep/only2.png"), "db/deep/only2.png");
  assert.equal(new FileIndex(["a/x.png", "b/x.png"]).resolve({ kind: "wiki", target: "x.png" }, "c/one.md"), null);
});

const rename = (text: string, files: string[], from: string, to: string, post = "jpa/one.md") => renameReferences(new Map([[post, text]]), files, from, to).get(post) ?? null;

test("이름을 바꾸면 모든 문법의 참조가 바뀌고 나머지 글자는 그대로다", () => {
  const files = ["jpa/old name.png", "jpa/other.png"];
  const before = `---\ncover: 'old name.png' # 표지\n---\n![a](<old name.png> "caption: old name.png")\n![b](old%20name.png?v=1)\n[원본](./old%20name.png)\n![[old name.png|설명|200]]\n<img src="old name.png" alt="x">\n\n\`\`\`image-grid\n![[old name.png]]\n![[other.png]]\n\`\`\`\n\n\`old name.png\` old name.png\n`;
  const after = `---\ncover: 'new.png' # 표지\n---\n![a](new.png "caption: old name.png")\n![b](new.png?v=1)\n[원본](./new.png)\n![[new.png|설명|200]]\n<img src="new.png" alt="x">\n\n\`\`\`image-grid\n![[new.png]]\n![[other.png]]\n\`\`\`\n\n\`old name.png\` old name.png\n`;
  assert.equal(rename(before, files, "jpa/old name.png", "jpa/new.png"), after);
  assert.equal(rename("![a](other.png)", files, "jpa/old name.png", "jpa/new.png"), null);
  assert.equal(rename("![a](<../my dir/x.png>)", ["my dir/x.png"], "my dir/x.png", "my dir/y.png"), "![a](<../my dir/y.png>)");
});

test("새 이름이 다른 이미지와 겹치면 폴더까지 적어 같은 이미지를 가리킨다", () => {
  const files = ["db/old.png", "security/flow.png", "jpa/near.png"];
  assert.equal(rename("![[old.png]] ![[flow.png]]", files, "db/old.png", "db/flow.png"), "![[db/flow.png]] ![[security/flow.png]]");
  // A file next to the post would win over the one that is meant.
  assert.equal(rename("![[old.png]]", files, "db/old.png", "db/near.png"), "![[db/near.png]]");
});
