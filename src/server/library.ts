import { readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import type { Field, Library, Series, Snippet, Tag } from "../shared/types.ts";
import { StudioError } from "./errors.ts";
import { writeAtomic } from "./files.ts";
import { type FileName, isInside, type Project, runCommand } from "./project.ts";
import { isImage } from "./references.ts";
import { decode, restoreFormat, toEditorText } from "./text.ts";

type Json = Record<string, unknown>;

export async function readLibrary(project: Project): Promise<Library> {
  const warnings: string[] = [];
  const load = async <T>(name: FileName, parse: (data: never) => T, fallback: T): Promise<T> => {
    const file = project.files[name];
    if (!file) return fallback;
    try {
      return parse(JSON.parse(withoutComments(await readFile(file, "utf8"))) as never);
    } catch (error) {
      // Astro writes the schema. The blog's render command has that done after a fresh install.
      if (name !== "schema" || (error as NodeJS.ErrnoException).code !== "ENOENT") {
        warnings.push(`${path.relative(project.root, file).split(path.sep).join("/")}을 읽지 못했습니다.`);
      }
      return fallback;
    }
  };
  const [snippets, fields, series, tags, files] = await Promise.all([
    load("snippets", parseSnippets, []),
    load("schema", parseFields, []),
    load("series", (data: Json[]) => data.map((entry): Series => ({ id: String(entry.id), title: String(entry.title), description: String(entry.description ?? "") })), []),
    load("tags", (data: Json[]) => data.map((entry): Tag => ({ name: String(entry.name), aliases: [entry.slug, ...(Array.isArray(entry.aliases) ? entry.aliases : [])].map(String) })), []),
    readdir(project.contentDir, { recursive: true, withFileTypes: true })
  ]);
  const images = files
    .filter((entry) => entry.isFile() && isImage(entry.name))
    .map((entry) => path.relative(project.contentDir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .sort((a, b) => a.localeCompare(b, "ko"));
  return { snippets, fields, series, tags, images, warnings };
}

/** VS Code allows comments and trailing commas in its snippet files. */
function withoutComments(text: string): string {
  return text.replace(/^\uFEFF/, "")
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string: string | undefined) => string ?? "")
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string: string | undefined) => string ?? "");
}

function parseSnippets(data: Record<string, { prefix?: string | string[]; body?: string | string[]; description?: string }>): Snippet[] {
  return Object.entries(data).flatMap(([name, entry]) => {
    const prefixes = [entry.prefix ?? []].flat();
    const body = [entry.body ?? []].flat().join("\n");
    return prefixes[0] && body ? [{ name, prefix: prefixes[0], body, description: entry.description ?? "" }] : [];
  });
}

function parseFields(schema: { properties?: Record<string, Json>; required?: string[] }): Field[] {
  return Object.entries(schema.properties ?? {}).flatMap(([name, entry]): Field[] => {
    const items = entry.items as Json | undefined;
    const values = entry.additionalProperties as Json | undefined;
    const kind = entry.type === "string" ? (entry.format === "date-time" ? "date" : "text")
      : entry.type === "integer" || entry.type === "number" ? "number"
      : entry.type === "boolean" ? "boolean"
      : entry.type === "array" && items?.type === "string" ? "list"
      : entry.type === "object" && values?.type === "string" ? "map" : null;
    return kind && !name.startsWith("$") ? [{ name, kind, required: schema.required?.includes(name) ?? false }] : [];
  });
}

/** Creates a draft with the blog's own command, so its rules and template apply. */
export async function createPost(project: Project, { path: target, title, category }: { path: string; title: string; category: string }): Promise<{ path: string }> {
  const args = [target.trim(), title.trim(), ...(category.trim() ? ["--category", category.trim()] : [])];
  const result = await runCommand(project, "newPost", args);
  let answer: { path?: unknown; error?: unknown } = {};
  try {
    answer = JSON.parse(result.stdout) as typeof answer;
  } catch {
    // Handled below together with answers of an unexpected shape.
  }
  if (typeof answer.error === "string") throw new StudioError(422, "new-post", answer.error);
  if (result.code !== 0 || typeof answer.path !== "string") throw new StudioError(502, "command", `새 글을 만들지 못했습니다. ${result.stderr.trim().slice(-400)}`);
  return { path: answer.path };
}

/** Adds a series at the end of the file and leaves the existing text as it is. */
export async function addSeries(project: Project, input: Series): Promise<Series> {
  const file = project.files.series;
  if (!file) throw new StudioError(422, "series", "studio.config.json에 series 파일이 없습니다.");
  const real = await realpath(file);
  if (!isInside(project.root, real)) throw new StudioError(400, "bad-path", "블로그 폴더 밖의 파일은 바꾸지 않습니다.");
  const [id, title, description] = [input.id, input.title, input.description].map((value) => value.trim()) as [string, string, string];
  if (!title || !description) throw new StudioError(422, "series", "시리즈 제목과 설명을 입력해 주세요.");
  if (!/^[\p{Ll}\p{Lo}\p{N}]+(-[\p{Ll}\p{Lo}\p{N}]+)*$/u.test(id)) throw new StudioError(422, "series", "시리즈 주소에는 소문자, 숫자, 한글과 하이픈(-)만 써 주세요.");

  const raw = decode(await readFile(real));
  const text = toEditorText(raw);
  const list = JSON.parse(text) as { id: string; order?: number }[];
  if (list.some((entry) => entry.id === id)) throw new StudioError(409, "series", `이미 있는 시리즈 주소입니다: ${id}`);
  const order = Math.max(0, ...list.map((entry) => entry.order ?? 0)) + 10;
  const entry = JSON.stringify({ id, title, description, order, status: "ongoing", featured: false }, null, 2).replace(/^/gm, "  ");
  const end = text.lastIndexOf("]");
  const next = `${text.slice(0, end).trimEnd()}${list.length ? "," : ""}\n${entry}\n${text.slice(end)}`;
  JSON.parse(next);
  await writeAtomic(real, restoreFormat(raw, next));
  return { id, title, description };
}
