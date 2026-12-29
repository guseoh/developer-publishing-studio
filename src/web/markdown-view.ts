import { imageUrl } from "./api.ts";
import css from "./preview.css?inline";

type Block = { line: number; key: string; node: ChildNode };
type ReadingPosition = { block: Block; offset: number };

const LINE = /^line:(\d+)$/;

/**
 * Shows the HTML of a post. `<!--line:N-->` before a block names its line in the
 * source. Only blocks that changed are replaced, so pictures do not flicker and
 * opened boxes stay open. The shadow root keeps Studio's styles out.
 */
export class MarkdownView {
  readonly #scroller: HTMLElement;
  readonly #root: ShadowRoot;
  readonly #body = document.createElement("article");
  #post = "";
  #blocks: Block[] = [];

  /** `onLink` gets addresses that lead away from this post. */
  constructor(scroller: HTMLElement, host: HTMLElement, onLink: (href: string) => void, onImage: (image: HTMLImageElement) => void) {
    this.#scroller = scroller;
    this.#root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = css;
    this.#root.append(style, this.#body);
    this.#root.addEventListener("keydown", (event) => {
      if (event instanceof KeyboardEvent && event.target instanceof HTMLImageElement && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        onImage(event.target);
      }
    });
    this.#root.addEventListener("click", (event) => {
      const link = (event.target as Element).closest("a[href]");
      if (!link) {
        if (event.target instanceof HTMLImageElement) onImage(event.target);
        return;
      }
      event.preventDefault();
      const href = link.getAttribute("href")!;
      if (href.startsWith("#")) this.#root.getElementById(decode(href.slice(1)))?.scrollIntoView();
      else onLink(href);
    });
  }

  /** Returns whether this is another post than before. */
  show(post: string, html: string, follow: boolean): boolean {
    const moved = post !== this.#post;
    const position = !moved && !follow ? this.position() : null;
    this.#post = post;
    const next = this.#parse(html);
    const old = moved ? [] : this.#blocks;
    if (moved) this.#body.replaceChildren();

    const shortest = Math.min(old.length, next.length);
    let head = 0;
    while (head < shortest && old[head]!.key === next[head]!.key) head += 1;
    let tail = 0;
    while (tail < shortest - head && old.at(-1 - tail)!.key === next.at(-1 - tail)!.key) tail += 1;

    const changed = next.slice(head, next.length - tail);
    const removed = old.slice(head, old.length - tail);
    const kept = [...old.slice(0, head).map((block, index) => [block, next[index]!] as const), ...Array.from({ length: tail }, (_, index) => [old.at(-1 - index)!, next.at(-1 - index)!] as const)];
    for (const [before, after] of kept) {
      const lines = comments(after.node);
      comments(before.node).forEach((comment, index) => (comment.data = lines[index]!.data));
      after.node = before.node;
    }
    changed.forEach(({ node }, index) => {
      const before = removed[index];
      if (before?.node instanceof HTMLDetailsElement && node instanceof HTMLDetailsElement && node.open === startsOpen(before.key)) node.open = before.node.open;
    });
    const following = tail ? old.at(-tail)!.node : null;
    for (const { node } of changed) this.#body.insertBefore(node, following);
    for (const { node } of removed) node.remove();
    this.#blocks = next;
    if (position) this.restore(position);
    else if (!moved && follow) this.#reveal(changed[0]?.node);
    return moved;
  }

  /** Keep the same paragraph in view when earlier blocks change height. */
  position(): ReadingPosition | null {
    const top = this.#scroller.getBoundingClientRect().top;
    for (const block of this.#blocks) {
      if (!(block.node instanceof Element)) continue;
      const rect = block.node.getBoundingClientRect();
      if (rect.bottom > top) return { block, offset: rect.top - top };
    }
    return null;
  }

  restore(position: ReadingPosition | null): void {
    if (!position) return;
    const { block, offset } = position;
    const target = this.#blocks.find((entry) => entry.node === block.node)
      ?? this.#blocks.find((entry) => entry.key === block.key)
      ?? this.#blocks.find((entry) => entry.line >= block.line);
    if (!(target?.node instanceof Element)) return;
    this.#scroller.scrollTop += target.node.getBoundingClientRect().top - this.#scroller.getBoundingClientRect().top - offset;
  }

  currentHeading(): number | undefined {
    const top = this.#scroller.getBoundingClientRect().top + 32;
    let current: number | undefined;
    for (const { line, node } of this.#blocks) {
      if (!(node instanceof HTMLHeadingElement)) continue;
      if (node.getBoundingClientRect().top > top) break;
      current = line;
    }
    return current;
  }

  /** Scrolls to where a source line is. A fraction is a place inside the line's block. */
  scrollToLine(line: number): void {
    const origin = this.#body.getBoundingClientRect().top;
    let before = { line: 1, top: 0 };
    for (const { line: start, element } of this.#places()) {
      const top = element.getBoundingClientRect().top - origin;
      if (start > line) {
        const share = Math.max(0, line - before.line) / (start - before.line);
        this.#scroller.scrollTop = line <= 1 ? 0 : before.top + share * (top - before.top);
        return;
      }
      before = { line: start, top };
    }
    this.#scroller.scrollTop = line <= 1 ? 0 : before.top;
  }

  *#places(): Generator<{ line: number; element: Element }> {
    for (const { line, node } of this.#blocks) {
      if (!(node instanceof Element)) continue;
      yield { line, element: node };
      for (const comment of comments(node)) {
        const element = comment.nextElementSibling;
        // Nothing is measured inside a closed box.
        if (element?.checkVisibility()) yield { line: Number(comment.data.match(LINE)![1]), element };
      }
    }
  }

  /** Brings what was just written into view. */
  #reveal(node: ChildNode | undefined): void {
    if (!(node instanceof Element)) return;
    const { top, bottom } = node.getBoundingClientRect();
    const view = this.#scroller.getBoundingClientRect();
    if (bottom < view.top + 8 || top > view.bottom - 24) node.scrollIntoView({ block: "center" });
  }

  #parse(html: string): Block[] {
    const template = document.createElement("template");
    template.innerHTML = html;
    for (const image of template.content.querySelectorAll("img")) {
      const file = resolveImage(this.#post, image.getAttribute("src") ?? "");
      if (file) image.setAttribute("src", imageUrl(file));
      if (!image.closest("a")) {
        image.tabIndex = 0;
        image.setAttribute("role", "button");
        image.setAttribute("aria-label", image.alt ? `${image.alt} 확대` : "이미지 확대");
      }
    }
    let line = 1;
    return [...template.content.childNodes].flatMap((node): Block[] => {
      const mark = node instanceof Comment && node.data.match(LINE);
      if (mark) line = Number(mark[1]);
      if (node instanceof Comment || (node instanceof Text && !node.data.trim())) return [];
      const key = node instanceof Element ? node.outerHTML.replace(/<!--line:\d+-->/g, "") : node.textContent ?? "";
      return [{ line, key, node }];
    });
  }
}

/** The image's path in the content folder, or null for an address elsewhere. */
export function resolveImage(post: string, src: string): string | null {
  if (!src || /^([a-z][a-z\d+.-]*:|\/|#)/i.test(src)) return null;
  const parts = post.split("/").slice(0, -1);
  for (const part of decode(src.replace(/[?#].*$/, "")).split("/")) {
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

const startsOpen = (key: string) => /^<details[^>]*\sopen/.test(key);

function comments(node: Node): Comment[] {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_COMMENT);
  const found: Comment[] = [];
  while (walker.nextNode()) if (LINE.test((walker.currentNode as Comment).data)) found.push(walker.currentNode as Comment);
  return found;
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
