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
    if (line === 'title: ""') add("frontmatter", "block", "제목이 필요합니다.");
    if (line.includes("[[없는 글]]")) add("wikilink", "block", "연결할 수 없는 링크입니다: [[없는 글]]");
    if (line.startsWith("#### ")) add("heading", "warn", "heading 단계를 건너뜁니다.");
  });
}
if (process.env.BROKEN_CHECK) { console.error("boom"); process.exit(3); }
console.log(JSON.stringify({ protocol: 1, posts, issues }));
`;

// Behaves like \`astro dev\`: records itself in .astro/dev.json and reloads pages on change.
const astro = `
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const server = createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  let source = "";
  try { source = readFileSync("src/content/blog" + decodeURI(url.pathname).replace(/^\\/blog/, "").replace(/\\/$/, "") + ".md", "utf8"); } catch {}
  if (url.searchParams.has("raw")) return response.end(source);
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end('<!doctype html><title>preview</title><main></main><script>const load=()=>fetch("?raw").then(r=>r.text()).then(t=>{document.querySelector("main").textContent=t});load();setInterval(load,150)</script>');
});
server.listen(0, "127.0.0.1", () => {
  mkdirSync(".astro", { recursive: true });
  writeFileSync(".astro/dev.json", JSON.stringify({ pid: process.pid, url: "http://127.0.0.1:" + server.address().port, startedAt: new Date().toISOString() }));
});
`;

export type Fixture = { root: string; content: string; data: string; file: (name: string) => string; remove: () => Promise<void> };

export async function createBlog(posts: Record<string, string | Uint8Array> = {}): Promise<Fixture> {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "studio-test-")));
  const root = path.join(base, "blog");
  const content = path.join(root, "src/content/blog");
  const files: Record<string, string | Uint8Array> = {
    "studio.config.json": JSON.stringify({
      protocol: 1,
      contentDir: "src/content/blog",
      commands: { check: ["node", "check.mjs"], format: ["node", "format.mjs"], newPost: ["node", "new.mjs"] }
    }),
    "check.mjs": check,
    "format.mjs": `let s="";for await(const c of process.stdin)s+=c;process.stdout.write(s.replace(/\\n{3,}/g,"\\n\\n"));`,
    "new.mjs": "",
    "node_modules/astro/package.json": JSON.stringify({ name: "astro", type: "module", bin: { astro: "./bin.mjs" } }),
    "node_modules/astro/bin.mjs": astro,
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
