import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export const post = (title: string, body = "본문입니다.", extra = "") =>
  `---\ntitle: "${title}"\ndescription: "설명"\ndate: 2026-12-01\ncategory: JPA\ntags:\n  - JPA\n${extra}---\n\n## 배경\n\n${body}\n`;

const check = `
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
const dir = "src/content/blog", issues = [], posts = [];
for (const name of readdirSync(dir, { recursive: true })) {
  if (!name.endsWith(".md") || path.basename(name).startsWith("_")) continue;
  const file = name.split(path.sep).join("/");
  posts.push({ path: file, url: "/blog/" + file.slice(0, -3) + "/" });
  readFileSync(path.join(dir, name), "utf8").split(/\\r?\\n/).forEach((line, i) => {
    const add = (rule, severity, message) => issues.push({ file: dir + "/" + file, line: i + 1, rule, severity, message });
    if (line === 'description: ""') issues.push({ file: dir + "/" + file, line: 1, rule: "frontmatter", severity: "block", message: "frontmatter에 \`description\`가 필요합니다." });
    if (line === 'title: ""') add("frontmatter", "block", "제목이 필요합니다.");
    if (line.includes("[[없는 글]]")) add("wikilink", "block", "연결할 수 없는 링크입니다: [[없는 글]]");
    if (line.startsWith("#### ")) add("heading", "warn", "heading 단계를 건너뜁니다.");
  });
}
if (process.env.BROKEN_CHECK) { console.error("boom"); process.exit(3); }
console.log(JSON.stringify({ protocol: 1, posts, issues }));
`;


const string = { type: "string" };
const date = { type: "string", format: "date-time" };
const schema = {
  type: "object",
  required: ["title", "description", "date", "category"],
  properties: {
    title: string, description: string, date, updated: date, category: string, tags: { type: "array", items: string },
    series: string, chapter: { type: "integer" }, cover: string, summary: { type: "array", items: string },
    testedWith: { type: "object", additionalProperties: string }, draft: { type: "boolean" }, $schema: string
  }
};

const newPost = `
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
const [target, title, , category = "JPA"] = process.argv.slice(2);
const file = "src/content/blog/" + target + ".md";
const answer = (value, code) => { console.log(JSON.stringify(value)); process.exit(code); };
if (!/^[a-z0-9-]+(\\/[a-z0-9-]+)+$/.test(target)) answer({ error: "경로가 올바르지 않습니다: " + target }, 1);
if (existsSync(file)) answer({ error: "이미 있는 파일입니다: " + file }, 1);
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, "---\\ntitle: " + JSON.stringify(title) + '\\ndescription: ""\\ndate: 2026-12-01\\ncategory: ' + JSON.stringify(category) + "\\ntags: []\\ndraft: true\\n---\\n");
answer({ path: target + ".md", category }, 0);
`;

// Answers like the blog's scripts/studio-render.mjs, with only a little Markdown.
const render = `
import { createInterface } from "node:readline";
const inline = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/!\\[(.*?)\\]\\((.*?)\\)/g, '<img alt="$1" src="$2">').replace(/(?<!!)\\[([^\\[]*?)\\]\\((.*?)\\)/g, '<a href="$2">$1</a>');
for await (const line of createInterface({ input: process.stdin })) {
  const { id, source } = JSON.parse(line);
  if (source.includes("렌더러 종료")) { console.error("plugin crashed"); process.exit(1); }
  if (source.includes("해석 불가")) { console.log(JSON.stringify({ id, error: "잘못된 문법입니다." })); continue; }
  const lines = source.split("\\n"), end = lines[0] === "---" ? lines.indexOf("---", 1) : -1, html = [];
  for (let i = end + 1; i < lines.length; i += 1) {
    if (!lines[i].trim()) continue;
    const start = i;
    while (lines[i + 1]?.trim() && !lines[i].startsWith("#")) i += 1;
    const text = lines.slice(start, i + 1).join("\\n"), heading = text.match(/^(#+) (.*)$/);
    html.push("<!--line:" + (start + 1) + "-->", heading ? "<h" + heading[1].length + ">" + inline(heading[2]) + "</h" + heading[1].length + ">" : text.startsWith("+++") ? "<details><summary>상자</summary><p>" + inline(text.slice(3)) + "</p></details>" : "<p>" + inline(text) + "</p>");
  }
  console.log(JSON.stringify({ id, html: html.join("\\n") }));
}
`;

export type Fixture = { root: string; content: string; data: string; file: (name: string) => string; remove: () => Promise<void> };

const verify = `
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const files = process.argv.slice(2);
console.log("verify " + files.join(" "));
if (!existsSync("node_modules/astro/package.json")) { console.error("no node_modules"); process.exit(1); }
for (const file of files) if (/빌드 실패/.test(readFileSync(file, "utf8"))) { console.error("ERROR 이미지를 처리하지 못했습니다: " + file); process.exit(1); }
if (files.some((file) => /느린 빌드/.test(readFileSync(file, "utf8")))) await new Promise((resolve) => setTimeout(resolve, 60000));
for (const name of readdirSync("src/content/blog", { recursive: true })) {
  if (!name.endsWith(".md") || path.basename(name).startsWith("_")) continue;
  const source = readFileSync(path.join("src/content/blog", name), "utf8");
  if (/^draft: true$/m.test(source)) continue;
  if (source.includes("미리보기 빌드 누락")) continue;
  const folder = path.join("dist/blog", name.slice(0, -3));
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "index.html"), '<!doctype html><html lang="ko"><meta charset="utf-8"><title>검증 빌드</title><body><main><pre>' + source.replace(/&/g, "&amp;").replace(/</g, "&lt;") + '</pre></main></body></html>');
}
`;

export async function createBlog(posts: Record<string, string | Uint8Array> = {}, deployMeta = "https://example.com/deploy-meta.json"): Promise<Fixture> {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "studio-test-")));
  const root = path.join(base, "blog");
  const content = path.join(root, "src/content/blog");
  const files: Record<string, string | Uint8Array> = {
    "studio.config.json": JSON.stringify({
      protocol: 1,
      contentDir: "src/content/blog",
      snippets: "snippets.json", schema: ".astro/blog.schema.json", series: "src/data/series.json", tags: "src/data/tags.json",
      publishable: ["src/content/blog/", "src/data/series.json", "src/data/tags.json"], deployMeta,
      commands: { check: ["node", "check.mjs"], verify: ["node", "verify.mjs"], format: ["node", "format.mjs"], newPost: ["node", "new.mjs"], render: ["node", "render.mjs"] }
    }),
    "check.mjs": check,
    "verify.mjs": verify,
    ".gitignore": "node_modules\n.astro\n",
    "format.mjs": `let s="";for await(const c of process.stdin)s+=c;process.stdout.write(s.replace(/\\n{3,}/g,"\\n\\n"));`,
    "new.mjs": newPost,
    "render.mjs": render,
    "snippets.json": `{
  // VS Code allows comments here
  "Callout": { "prefix": "callout", "body": ["> [!\${1|NOTE,TIP,WARNING|}] \${2:제목}", "> \${0}"], "description": "콜아웃 상자" },
  "Java fence": { "prefix": "java", "body": ["\`\`\`java", "\${0}", "\`\`\`"], },
}`,
    ".astro/blog.schema.json": JSON.stringify(schema),
    "src/data/series.json": `[\n  {\n    "id": "jpa-basics",\n    "title": "JPA 기초",\n    "description": "설명",\n    "order": 10,\n    "status": "ongoing",\n    "featured": true\n  }\n]\n`,
    "src/data/tags.json": JSON.stringify([{ slug: "spring", name: "Spring", aliases: ["스프링"] }]),
    "node_modules/astro/package.json": JSON.stringify({ name: "astro" }),
    "src/content/blog/_template.md": post("틀"),
    ...Object.fromEntries(Object.entries(posts).map(([name, value]) => [`src/content/blog/${name}`, value]))
  };
  for (const [name, value] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), value);
  }
  return {
    root, content, data: path.join(base, "data"),
    file: (name) => path.join(content, name),
    remove: () => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  };
}

export async function until<T>(read: () => T | Promise<T>, message = "조건이 충족되지 않았습니다.", timeout = 8_000): Promise<NonNullable<T>> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await read();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(message);
}
