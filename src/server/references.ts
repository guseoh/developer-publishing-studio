// Finds what a post refers to, with exact positions in the source. The rules for
// turning a reference into a file are the blog's (src/plugins/remark-wikilinks.mjs
// and scripts/image-usage.mjs there); tests/blog/contract.test.ts compares them.
import path from "node:path";
import { GFM, parser as commonmark } from "@lezer/markdown";
import { isScalar, parseDocument, visit } from "yaml";

export type Reference = {
  /** image: shown in the post. wiki: shown, and looked up by name like Obsidian does. link: only linked. */
  kind: "image" | "wiki" | "link";
  /** The address or file name, without escapes. */
  target: string;
  /** Where it is written, including `<` and `>` around an address. */
  from: number;
  to: number;
  line: number;
};

const parser = commonmark.configure(GFM);
const WIKI_IMAGE = /!\[\[([^\]|#]+?)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/dg;
const ATTRIBUTE = /\b(src|href|poster)\s*=\s*(["'])(.*?)\2/dgis;
const MENTION = /^::link-mention\s*\{[^}\n]*?\b(?:url|href)\s*=\s*["“]([^"”\n]+)/dgm;
const CARD = /^\s*(?:url|image|favicon):\s*["']?(https?:\/\/[^\s"']+)/dgm;

/** Everything `source` refers to, in order. It has "\n" line endings. Examples in code and comments are left out. */
export function findReferences(source: string): Reference[] {
  const found: Omit<Reference, "line">[] = [];
  const info = source.match(/^---[ \t]*\n([\s\S]*?\n)?---[ \t]*(?:\n|$)/);
  if (info) readInfo(info[1] ?? "", source.indexOf("\n") + 1, found);

  const start = info?.[0].length ?? 0;
  const text = source.slice(start);
  const add = (kind: Reference["kind"], raw: string, from: number) => found.push({ kind, target: unescape(raw), from: start + from, to: start + from + raw.length });
  const scan = (pattern: RegExp, from: number, to: number, use: (match: RegExpExecArray) => void) => {
    for (const match of text.slice(from, to).matchAll(pattern)) use(match);
  };
  /** Text that is not read as Markdown. */
  const literal: [number, number][] = [];

  parser.parse(text).iterate({
    enter(node) {
      switch (node.name) {
        case "URL": {
          const parent = node.node.parent?.name ?? "";
          const bare = !["Image", "Link", "LinkReference", "Autolink"].includes(parent);
          // An address in running text can be read with the quote after it.
          const raw = bare ? text.slice(node.from, node.to).split(/["“”]/)[0]! : text.slice(node.from, node.to);
          const angled = raw.startsWith("<");
          found.push({ kind: parent === "Image" ? "image" : "link", target: unescape(angled ? raw.slice(1, -1) : raw), from: start + node.from, to: start + node.from + raw.length });
          return;
        }
        case "HTMLBlock": case "HTMLTag":
          literal.push([node.from, node.to]);
          scan(ATTRIBUTE, node.from, node.to, (match) => {
            if (inComment(text.slice(node.from, node.to), match.index)) return;
            const [from, to] = match.indices![3]!;
            found.push({ kind: match[1]!.toLowerCase() === "href" ? "link" : "image", target: match[3]!.replaceAll("&amp;", "&"), from: start + node.from + from, to: start + node.from + to });
          });
          return false;
        case "FencedCode": {
          literal.push([node.from, node.to]);
          const language = node.node.getChild("CodeInfo");
          const name = language && text.slice(language.from, language.to).split(/[\s{]/)[0];
          const code = node.node.getChild("CodeText");
          if (code && name === "image-grid") scan(WIKI_IMAGE, code.from, node.to, (match) => add("wiki", match[1]!, code.from + match.indices![1]![0]));
          if (code && name === "cardlink") scan(CARD, code.from, node.to, (match) => add("link", match[1]!, code.from + match.indices![1]![0]));
          return false;
        }
        case "CodeBlock": case "InlineCode": case "Comment": case "CommentBlock":
          literal.push([node.from, node.to]);
          return false;
        default:
          return;
      }
    }
  });
  const isLiteral = (at: number) => literal.some(([from, to]) => at >= from && at < to);
  scan(WIKI_IMAGE, 0, text.length, (match) => {
    if (isLiteral(match.index)) return;
    // Inside a table the "|" after the name is escaped.
    add("wiki", match[1]!.replace(/\\$/, ""), match.indices![1]![0]);
  });
  scan(MENTION, 0, text.length, (match) => {
    if (!isLiteral(match.index)) add("link", match[1]!, match.indices![1]![0]);
  });

  let line = 1;
  let read = 0;
  return found.sort((a, b) => a.from - b.from).filter((entry, index, all) => entry.from !== all[index - 1]?.from).map((entry) => {
    for (; read < entry.from; read += 1) if (source[read] === "\n") line += 1;
    return { ...entry, line };
  });
}

/** The thumbnail, and any address written as a value. */
function readInfo(yaml: string, start: number, found: Omit<Reference, "line">[]): void {
  visit(parseDocument(yaml), {
    Pair(_, pair) {
      const node = pair.value;
      if (!isScalar(node) || typeof node.value !== "string" || !node.range) return;
      const cover = isScalar(pair.key) && pair.key.value === "cover";
      if (!cover && !/^https?:\/\/\S+$/.test(node.value)) return;
      const quoted = node.type === "QUOTE_DOUBLE" || node.type === "QUOTE_SINGLE" ? 1 : 0;
      found.push({ kind: cover ? "image" : "link", target: node.value, from: start + node.range[0] + quoted, to: start + node.range[1] - quoted });
    }
  });
}

const unescape = (text: string) => text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
const inComment = (html: string, at: number) => html.lastIndexOf("<!--", at) > html.lastIndexOf("-->", at);

/** Looks files up by the paths they have in the blog, whatever Unicode form the disk uses. */
export class FileIndex {
  readonly #files = new Map<string, string>();
  readonly #byName = new Map<string, string[]>();

  /** `files` are relative to the content folder. */
  constructor(files: Iterable<string>) {
    for (const file of files) {
      const key = file.normalize("NFC");
      this.#files.set(key, file);
      if (!isImage(key)) continue;
      const name = path.posix.basename(key);
      this.#byName.set(name, [...(this.#byName.get(name) ?? []), key]);
    }
  }

  /** The file a reference in `post` leads to, or null when there is none in the content folder. */
  resolve(reference: Pick<Reference, "kind" | "target">, post: string): string | null {
    const folder = path.posix.dirname(post.normalize("NFC"));
    if (reference.kind === "wiki") {
      const name = reference.target.trim().replaceAll("\\", "/").normalize("NFC");
      const near = path.posix.join(folder, name);
      if (this.#files.has(near) && isImage(near)) return this.#files.get(near)!;
      const same = (this.#byName.get(path.posix.basename(name)) ?? []).filter((file) => !name.includes("/") || file.endsWith(`/${name}`) || file === name);
      return same.length === 1 ? this.#files.get(same[0]!)! : null;
    }
    if (/^(?:[a-z][\w+.-]*:|\/|#)/i.test(reference.target)) return null;
    try {
      const name = decodeURIComponent(reference.target.split(/[?#]/)[0]!).normalize("NFC");
      return name ? this.#files.get(path.posix.join(folder, name)) ?? null : null;
    } catch {
      return null;
    }
  }
}

export const isImage = (name: string): boolean => /\.(png|jpe?g|webp|gif|avif|svg)$/i.test(name);

/**
 * The posts whose text changes when the image `from` becomes `to`. Every other
 * reference keeps leading to the file it leads to now, also when the new name
 * makes a short `![[name]]` ambiguous.
 */
export function renameReferences(sources: Map<string, string>, files: Iterable<string>, from: string, to: string): Map<string, string> {
  const names = [...files];
  const before = new FileIndex(names);
  const after = new FileIndex([...names.filter((file) => file !== from), to]);
  const changed = new Map<string, string>();
  for (const [post, source] of sources) {
    let text = source;
    for (const reference of findReferences(source).reverse()) {
      const file = before.resolve(reference, post);
      if (!file) continue;
      const wanted = file === from ? to : file;
      const leads = (target: string) => after.resolve({ kind: reference.kind, target }, post) === wanted;
      if (file !== from && leads(reference.target)) continue;
      const raw = source.slice(reference.from, reference.to);
      const angled = raw.startsWith("<");
      const [, folder = "", query = ""] = raw.slice(angled ? 1 : 0, angled ? -1 : undefined).match(/^((?:[^?#]*\/)?)[^/?#]*([\s\S]*)$/) ?? [];
      const name = path.posix.basename(wanted);
      let next = folder + name + (reference.kind === "wiki" ? "" : query);
      if (!leads(unescape(next))) next = wanted;
      if (!leads(unescape(next))) throw new Error(`${post}의 이미지 주소를 바꿀 수 없습니다: ${raw}`);
      // Prettier, which the blog's format check uses, keeps < > only where it needs them.
      if (angled && /[\s()<>]/.test(next)) next = `<${next}>`;
      text = text.slice(0, reference.from) + next + text.slice(reference.to);
    }
    if (text !== source) changed.set(post, text);
  }
  return changed;
}
