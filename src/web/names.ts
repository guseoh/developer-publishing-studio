import { slug } from "github-slugger";
import type { PostSummary } from "../shared/types.ts";
import type { Suggestions } from "./assist.ts";
import type { Heading } from "./headings.ts";

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const folder = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const withoutExtension = (name: string) => name.replace(/\.[^.]+$/, "");

/** Keeps only characters the server accepts in a file name. */
export const toFileName = (text: string) => text.normalize("NFC").replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_-]/gu, "").replace(/^[-_]+/, "");
export const toSlug = (text: string) => slug(text.normalize("NFC")).replace(/[^\p{Ll}\p{Lo}\p{N}-]/gu, "").replace(/-+/g, "-").replace(/^-|-$/g, "");

/** "post-name-nearest-heading", with a number when that name is taken in the post's folder. */
export function suggestImageName(post: string, headings: Heading[], line: number, images: string[]): string {
  const heading = headings.findLast((entry) => entry.line <= line)?.text ?? "";
  const words = [toSlug(withoutExtension(baseName(post))), toSlug(heading)].filter(Boolean).join("-");
  const name = toFileName([...words].slice(0, 50).join("")).replace(/-+$/, "") || "image";
  const taken = new Set(images.filter((image) => folder(image) === folder(post)).map((image) => withoutExtension(baseName(image)).normalize("NFC").toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let number = 2; ; number += 1) if (!taken.has(`${name}-${number}`.toLowerCase())) return `${name}-${number}`;
}

/** Link text the blog resolves to exactly one post: the title, or the address when that is not possible. */
export function linkTargets(posts: PostSummary[], current: string | null, urls: Record<string, string>): Suggestions["links"] {
  const titles = new Map<string, number>();
  for (const { title } of posts) titles.set(title.toLowerCase(), (titles.get(title.toLowerCase()) ?? 0) + 1);
  return posts.filter((post) => post.path !== current).map(({ title, path }) => ({
    title, path,
    insert: titles.get(title.toLowerCase()) === 1 && !/[|\]#]/.test(title)
      ? title
      : (urls[path]?.replace(/^\/blog\//, "") ?? withoutExtension(path)).replace(/^\/+|\/+$/g, "")
  }));
}

export function imageTargets(images: string[], current: string | null): Suggestions["images"] {
  return images.map((path) => (folder(path) === folder(current ?? "") ? { name: baseName(path), near: true } : { name: path, near: false }));
}
