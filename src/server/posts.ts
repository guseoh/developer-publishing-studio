import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { infoLines } from "../shared/lines.ts";
import type { PostDocument, PostSummary } from "../shared/types.ts";
import { StudioError } from "./errors.ts";
import { writeAtomic } from "./files.ts";
import { isInside } from "./project.ts";
import type { SnapshotStore } from "./snapshots.ts";
import { decode, hashBytes, restoreFormat, toEditorText } from "./text.ts";

export class PostStore {
  readonly #contentDir: string;
  readonly #snapshots: SnapshotStore;
  /** The last content Studio wrote, to recognise content written by others and to keep what they replaced. */
  readonly #written = new Map<string, { hash: string; bytes: Buffer }>();
  readonly #queues = new Map<string, Promise<unknown>>();

  constructor(contentDir: string, snapshots: SnapshotStore) {
    this.#contentDir = contentDir;
    this.#snapshots = snapshots;
  }

  async list(): Promise<PostSummary[]> {
    const entries = await readdir(this.#contentDir, { recursive: true, withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile() && isPostName(entry.name))
      .map((entry) => path.relative(this.#contentDir, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
    const posts = await Promise.all(files.map(async (file): Promise<PostSummary> => {
      const source = await readFile(path.join(this.#contentDir, file), "utf8").catch(() => "");
      return { path: file, ...readSummary(source, file) };
    }));
    return posts.sort((a, b) => b.date.localeCompare(a.date) || a.path.localeCompare(b.path));
  }

  read(post: string): Promise<PostDocument> {
    return this.#serialize(post, async () => {
      const bytes = await readFile(await this.#resolve(post)).catch(missing);
      const hash = hashBytes(bytes);
      await this.#keepReplaced(post, hash);
      return { path: post, source: toEditorText(decode(bytes)), hash };
    });
  }

  /** What a changed file holds now, and whether Studio itself wrote that. Called for every change on disk. */
  changed(post: string): Promise<{ hash: string | null; own: boolean }> {
    return this.#serialize(post, async () => {
      const hash = await this.hash(post);
      const own = hash !== null && this.#written.get(post)?.hash === hash;
      await this.#keepReplaced(post, hash);
      return { hash, own };
    });
  }

  /** Leaves the latest text of every post in the history, for changes made while Studio is closed. */
  async close(): Promise<void> {
    await Promise.all([...this.#written.keys()].map((post) => this.#serialize(post, () => this.#keepReplaced(post, null))));
  }

  /** The real folder of an existing post, for files saved next to it. */
  async directory(post: string): Promise<string> {
    return path.dirname(await this.#resolve(post));
  }

  /** The real file of an existing post. */
  async locate(post: string): Promise<{ file: string }> {
    return { file: await this.#resolve(post) };
  }

  /** The bytes saving `source` would write, without writing them. */
  async encode(post: string, source: string): Promise<{ file: string; bytes: Buffer }> {
    const file = await this.#resolve(post);
    return { file, bytes: Buffer.from(restoreFormat(decode(await readFile(file).catch(missing)), source.replace(/\r\n?/g, "\n")), "utf8") };
  }

  async hash(post: string): Promise<string | null> {
    return readFile(path.join(this.#contentDir, post)).then(hashBytes, () => null);
  }

  /**
   * Saves only if the file is still the version the editor started from.
   * `baseHash: null` recreates a file that was deleted meanwhile. `keep` always
   * leaves the old content in the history.
   */
  save(post: string, source: string, baseHash: string | null, keep = false): Promise<PostDocument> {
    return this.#serialize(post, async () => {
      const file = await this.#resolve(post, baseHash === null);
      const current = await readFile(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      const currentHash = current ? hashBytes(current) : null;
      if (currentHash !== baseHash) {
        await this.#keepReplaced(post, currentHash);
        throw new StudioError(409, "conflict", "다른 프로그램이 이 글을 바꿨습니다.", {
          disk: current ? { path: post, source: toEditorText(decode(current)), hash: currentHash } : null
        });
      }

      const raw = current ? decode(current) : "";
      const bytes = Buffer.from(restoreFormat(raw, source.replace(/\r\n?/g, "\n")), "utf8");
      const hash = hashBytes(bytes);
      if (hash !== currentHash) {
        // Content written by another program is always kept, whatever the interval.
        if (current) await this.#snapshots.add(post, current, keep || this.#written.get(post)?.hash !== currentHash);
        await writeAtomic(file, bytes);
      }
      this.#written.set(post, { hash, bytes });
      return { path: post, source: toEditorText(bytes.toString("utf8")), hash };
    });
  }

  /** The history only has what Studio replaced. When another program replaces a file, Studio's own last text goes there too. */
  async #keepReplaced(post: string, hash: string | null): Promise<void> {
    const written = this.#written.get(post);
    if (!written || written.hash === hash) return;
    try {
      await this.#snapshots.add(post, written.bytes, true);
      this.#written.delete(post);
    } catch (error) {
      // The post must still open. The next change tries again.
      console.error("저장 기록을 남기지 못했습니다:", (error as Error).message);
    }
  }

  /** Rejects anything that is not a Markdown post inside the content folder. */
  async #resolve(post: string, mayBeMissing = false): Promise<string> {
    const denied = new StudioError(400, "bad-path", "글 폴더 안의 Markdown 파일만 열 수 있습니다.");
    const parts = post.split("/");
    if (post.includes("\\") || post.includes("\0") || path.isAbsolute(post) || /^[a-z]:/i.test(post)) throw denied;
    if (parts.some((part) => part === "" || part === "." || part === "..") || !isPostName(parts.at(-1) ?? "")) throw denied;
    const file = path.join(this.#contentDir, ...parts);
    const exists = await lstat(file).then(() => true, () => false);
    if (!exists && !mayBeMissing) missing({ code: "ENOENT" });
    // Follow symbolic links before deciding whether the target is inside.
    const real = exists
      ? await realpath(file)
      : path.join(await realpath(path.dirname(file)).catch(missing), path.basename(file));
    if (!isInside(this.#contentDir, real)) throw denied;
    return real;
  }

  #serialize<T>(post: string, task: () => Promise<T>): Promise<T> {
    const next = (this.#queues.get(post) ?? Promise.resolve()).then(task, task);
    const settled = next.catch(() => undefined);
    this.#queues.set(post, settled);
    void settled.then(() => {
      if (this.#queues.get(post) === settled) this.#queues.delete(post);
    });
    return next;
  }
}

function missing(error: { code?: string }): never {
  if (error.code === "ENOENT") throw new StudioError(404, "missing", "글 파일이 없습니다. 이동하거나 삭제했는지 확인해 주세요.");
  throw error;
}

export function isPostName(name: string): boolean {
  return name.endsWith(".md") && !name.startsWith("_") && !name.startsWith(".");
}

export function readSummary(source: string, file: string): Omit<PostSummary, "path"> {
  const editorText = toEditorText(source);
  const fallback = { title: path.posix.basename(file, ".md"), category: "", date: "", draft: false, tags: [], infoLines: infoLines(editorText) };
  const yaml = editorText.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1];
  if (!yaml) return fallback;
  let data: Record<string, unknown> = {};
  try {
    data = (parse(yaml) ?? {}) as Record<string, unknown>;
  } catch {
    // A post with broken YAML still has to be listed so it can be repaired.
    data = Object.fromEntries([...yaml.matchAll(/^(title|category|date|draft):\s*(.+)$/gm)].map((match) => [match[1], match[2]?.replace(/^(["'])(.*)\1$/, "$2")]));
  }
  const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");
  return {
    title: text(data.title) || fallback.title,
    category: text(data.category),
    date: text(data.date),
    draft: data.draft === true || data.draft === "true",
    infoLines: fallback.infoLines,
    tags: Array.isArray(data.tags) ? data.tags.map(text).filter(Boolean) : [],
    ...(text(data.series) ? { series: text(data.series) } : {}),
    ...(typeof data.chapter === "number" ? { chapter: data.chapter } : {})
  };
}
