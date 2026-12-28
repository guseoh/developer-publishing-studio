import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ImageInfo, ImageList, RenamePlan, TrashedImage } from "../shared/types.ts";
import { StudioError } from "./errors.ts";
import { removeFile, writeNew } from "./files.ts";
import { isPostName, type PostStore } from "./posts.ts";
import { isInside, type Project } from "./project.ts";
import { FileIndex, findReferences, isImage, renameReferences } from "./references.ts";
import { decode, hashBytes, toEditorText } from "./text.ts";

/** Decided by the content, because names and clipboard types can be wrong. */
function imageExtension(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  const ascii = (from: number, to: number) => bytes.toString("latin1", from, to);
  if (bytes.readUInt32BE(0) === 0x89504e47) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return "gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (/^ftypavi[fs]$/.test(ascii(4, 12))) return "avif";
  if (/^\uFEFF?\s*(?:<\?xml[^>]*>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(bytes.toString("utf8", 0, 4096))) return "svg";
  return null;
}

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", svg: "image/svg+xml" };

function checkName(stem: string): void {
  if (!/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(stem) || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) {
    throw new StudioError(400, "image-name", "파일 이름에는 글자, 숫자, 하이픈(-), 밑줄(_)만 써 주세요.");
  }
}

/** Saves an image under a name nothing else has. */
async function saveNew(directory: string, file: string, bytes: Uint8Array): Promise<void> {
  const exists = new StudioError(409, "exists", `같은 이름의 파일이 이미 있습니다: ${file}`);
  // Windows and macOS treat Image.png and image.png as one file; Linux builds do not.
  if ((await readdir(directory)).some((entry) => entry.normalize("NFC").toLowerCase() === file.normalize("NFC").toLowerCase())) throw exists;
  await writeNew(path.join(directory, file), bytes).catch((error: NodeJS.ErrnoException) => {
    throw error.code === "EEXIST" ? exists : error;
  });
}

/** Saves a new image next to a post. `name` has no extension. An existing file is never replaced. */
export async function saveImage(directory: string, name: string, bytes: Buffer): Promise<{ name: string }> {
  const extension = imageExtension(bytes);
  if (!extension) throw new StudioError(415, "image", "PNG, JPG, GIF, WebP, AVIF, SVG 이미지만 넣을 수 있습니다.");
  const stem = name.normalize("NFC");
  checkName(stem);
  await saveNew(directory, `${stem}.${extension}`, bytes);
  return { name: `${stem}.${extension}` };
}

type Content = { files: string[]; sources: Map<string, { source: string; hash: string }> };
const TRASHED = /^(\d{13})-[0-9a-f]{8}$/;

/** The images already in the blog: where they are used, their names, and the ones nobody needs. */
export class Images {
  readonly #root: string;
  readonly #posts: PostStore;
  readonly #trash: string;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(project: Project, posts: PostStore, dataDir: string) {
    this.#root = project.contentDir;
    this.#posts = posts;
    this.#trash = path.join(dataDir, "trash", createHash("sha256").update(project.root).digest("hex").slice(0, 16));
  }

  async list(): Promise<ImageList> {
    return { images: await this.#images(await this.#read()), trash: await this.#trashed() };
  }

  async read(image: string): Promise<{ bytes: Buffer; type: string }> {
    const { files } = await this.#files();
    if (!isImage(image) || !files.includes(image)) throw notFound(image);
    const bytes = await readFile(this.#path(image));
    return { bytes, type: TYPES[imageExtension(bytes) ?? ""] ?? "application/octet-stream" };
  }

  /** What renaming would change. `name` has no extension; folder and extension stay. */
  async plan(image: string, name: string): Promise<RenamePlan> {
    const content = await this.#read();
    if (!isImage(image) || !content.files.includes(image)) throw notFound(image);
    const stem = name.normalize("NFC");
    checkName(stem);
    const file = stem + path.posix.extname(image);
    const to = path.posix.join(path.posix.dirname(image), file);
    if (to === image) throw new StudioError(400, "image-name", "지금 이름과 같습니다.");
    if (content.files.some((entry) => entry.normalize("NFC").toLowerCase() === to.toLowerCase())) {
      throw new StudioError(409, "exists", to.toLowerCase() === image.normalize("NFC").toLowerCase()
        ? "대소문자만 바꾸면 Windows와 GitHub에서 다르게 보일 수 있습니다. 다른 이름을 써 주세요."
        : `같은 이름의 파일이 이미 있습니다: ${file}`);
    }
    let changed: Map<string, string>;
    try {
      changed = renameReferences(new Map([...content.sources].map(([post, { source }]) => [post, source])), content.files, image, to);
    } catch (error) {
      throw new StudioError(409, "image-name", (error as Error).message);
    }
    const locked = [...changed.keys()].find((post) => !isPostName(path.posix.basename(post)));
    if (locked) throw new StudioError(409, "image-name", `Studio가 고치지 않는 파일에서 이 이미지를 씁니다: ${locked}`);
    return { from: image, to, posts: [...changed].map(([post, after]) => ({ path: post, before: content.sources.get(post)!.source, after, hash: content.sources.get(post)!.hash })) };
  }

  /**
   * Renames the image and every reference to it, or nothing. The new file is there
   * before a post names it and the old one goes last, so also a crash in between
   * leaves every post with its image.
   */
  rename(image: string, name: string, hashes: Record<string, string>): Promise<{ to: string }> {
    return this.#exclusive(async () => {
      const plan = await this.plan(image, name);
      if (plan.posts.length !== Object.keys(hashes).length || plan.posts.some((post) => hashes[post.path] !== post.hash)) {
        throw new StudioError(409, "changed", "확인하는 사이에 글이 바뀌었습니다. 바뀔 내용을 다시 확인해 주세요.");
      }
      const target = this.#path(plan.to);
      await saveNew(path.dirname(target), path.basename(target), await readFile(this.#path(image)));
      const done: { path: string; before: string; hash: string }[] = [];
      try {
        for (const post of plan.posts) {
          const saved = await this.#posts.save(post.path, post.after, post.hash, true);
          done.push({ path: post.path, before: post.before, hash: saved.hash });
        }
        await removeFile(this.#path(image));
      } catch (error) {
        const left: string[] = [];
        for (const post of done.reverse()) await this.#posts.save(post.path, post.before, post.hash).catch(() => left.push(post.path));
        const reason = error instanceof StudioError && error.code === "conflict" ? "그 사이에 다른 프로그램이 글을 바꿨습니다." : (error as Error).message;
        // Someone edited these meanwhile, so they keep the new name and need the new file.
        if (left.length) throw new StudioError(500, "rename", `이름을 다 바꾸지 못했습니다. ${reason} 이 글은 새 이름을 쓰고 있어 두 이미지를 모두 남겼습니다: ${left.join(", ")}`);
        await rm(target, { force: true });
        throw new StudioError(error instanceof StudioError ? error.status : 500, "rename", `이름을 바꾸지 못해 처음 상태로 되돌렸습니다. ${reason}`);
      }
      return { to: plan.to };
    });
  }

  /** Moves images nobody uses to Studio's own trash, from where they can come back. */
  discard(names: string[]): Promise<void> {
    return this.#exclusive(async () => {
      const images = new Map((await this.#images(await this.#read())).map((image) => [image.path, image]));
      const chosen = [...new Set(names)].map((name) => images.get(name) ?? missing(name));
      const used = chosen.find((image) => image.uses.length > 0);
      if (used) throw new StudioError(409, "used", `글에서 쓰고 있는 이미지입니다: ${used.path} (${used.uses[0]!.post})`);
      for (const { path: image } of chosen) {
        const bytes = await readFile(this.#path(image));
        const folder = path.join(this.#trash, `${Date.now()}-${randomBytes(4).toString("hex")}`);
        await mkdir(folder, { recursive: true });
        await writeFile(path.join(folder, "item.json"), JSON.stringify({ path: image, size: bytes.length }));
        await writeNew(path.join(folder, "file"), bytes);
        await removeFile(this.#path(image));
      }
    });
  }

  restore(id: string): Promise<{ path: string }> {
    return this.#exclusive(async () => {
      const item = (await this.#trashed()).find((entry) => entry.id === id);
      if (!item) throw new StudioError(404, "missing-image", "휴지통에 없는 이미지입니다.");
      const target = this.#path(item.path);
      if (!isInside(this.#root, target) || !isImage(target)) throw new StudioError(400, "bad-path", "글 폴더 안으로만 되돌릴 수 있습니다.");
      await mkdir(path.dirname(target), { recursive: true });
      await saveNew(path.dirname(target), path.basename(target), await readFile(path.join(this.#trash, id, "file")));
      await rm(path.join(this.#trash, id), { recursive: true, force: true });
      return { path: item.path };
    });
  }

  async #trashed(): Promise<TrashedImage[]> {
    const ids = (await readdir(this.#trash).catch(() => [] as string[])).filter((id) => TRASHED.test(id)).sort().reverse();
    const items = await Promise.all(ids.map(async (id): Promise<TrashedImage | null> => {
      try {
        const { path: image, size } = JSON.parse(await readFile(path.join(this.#trash, id, "item.json"), "utf8")) as { path: string; size: number };
        await stat(path.join(this.#trash, id, "file"));
        return { id, path: image, size, deletedAt: new Date(Number(id.slice(0, 13))).toISOString() };
      } catch {
        return null;
      }
    }));
    return items.filter((item) => item !== null);
  }

  async #images({ files, sources }: Content): Promise<ImageInfo[]> {
    const index = new FileIndex(files);
    const uses = new Map<string, ImageInfo["uses"]>();
    for (const [post, { source }] of sources) {
      for (const reference of findReferences(source)) {
        const file = index.resolve(reference, post);
        if (file) uses.set(file, [...(uses.get(file) ?? []), { post, line: reference.line }]);
      }
    }
    const images = await Promise.all(files.filter(isImage).map(async (file) => ({ path: file, size: (await stat(this.#path(file))).size, uses: uses.get(file) ?? [] })));
    return images.sort((a, b) => a.path.localeCompare(b.path, "ko"));
  }

  async #files(): Promise<{ files: string[] }> {
    const entries = await readdir(this.#root, { recursive: true, withFileTypes: true });
    return { files: entries.filter((entry) => entry.isFile()).map((entry) => path.relative(this.#root, path.join(entry.parentPath, entry.name)).split(path.sep).join("/")).sort() };
  }

  /** All Markdown files, also the template: an image is only unused when none of them has it. */
  async #read(): Promise<Content> {
    const { files } = await this.#files();
    const sources = new Map(await Promise.all(files.filter((file) => file.endsWith(".md")).map(async (file) => {
      const bytes = await readFile(this.#path(file));
      try {
        return [file, { source: toEditorText(decode(bytes)), hash: hashBytes(bytes) }] as const;
      } catch {
        throw new StudioError(422, "not-utf8", `UTF-8이 아닌 글이 있어 이미지를 쓰는 곳을 확인할 수 없습니다: ${file}`);
      }
    })));
    return { files, sources };
  }

  #path(file: string): string {
    return path.join(this.#root, ...file.split("/"));
  }

  #exclusive<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(task, task);
    this.#queue = next.catch(() => undefined);
    return next;
  }
}

const notFound = (image: string) => new StudioError(404, "missing-image", `이미지가 없습니다: ${image}`);
function missing(image: string): never {
  throw notFound(image);
}
