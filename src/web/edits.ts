// Editing commands moved from the blog's VS Code extension (tools/vscode-obsidian-shortcuts/edits.cjs).
// They work on plain text and offsets, so they do not depend on the editor.

export type Range = { anchor: number; head: number };
export type Edit = { from: number; to: number; insert: string };
export type Plan = { edits: Edit[]; selections: Range[] };
export type WrapKind = "inline" | "codeblock" | "details" | "more";

function lineStarts(text: string): number[] {
  const starts = [0];
  for (const match of text.matchAll(/\r\n|\n|\r/g)) starts.push(match.index + match[0].length);
  return starts;
}

function lineAt(starts: number[], offset: number): number {
  let line = 0;
  while (line + 1 < starts.length && starts[line + 1]! <= offset) line += 1;
  return line;
}

const bounds = (range: Range): [number, number] => [Math.min(range.anchor, range.head), Math.max(range.anchor, range.head)];

export function apply(text: string, edits: Edit[]): string {
  return [...edits].sort((a, b) => b.from - a.from).reduce((result, edit) => result.slice(0, edit.from) + edit.insert + result.slice(edit.to), text);
}

/** Adds or removes one quote level on every selected line. */
export function quote(text: string, selections: Range[], remove = false): Plan {
  const starts = lineStarts(text);
  const selected = new Set<number>();
  for (const range of selections) {
    const [from, to] = bounds(range);
    for (let line = lineAt(starts, from); line <= lineAt(starts, to); line += 1) selected.add(line);
  }
  const edits = [...selected].sort((a, b) => a - b).flatMap((line): Edit[] => {
    const from = starts[line]!;
    if (!remove) return [{ from, to: from, insert: "> " }];
    const prefix = text.slice(from).match(/^> ?/)?.[0];
    return prefix ? [{ from, to: from + prefix.length, insert: "" }] : [];
  });
  const map = (offset: number, stayAtStart: boolean) => {
    let delta = 0;
    for (const edit of edits) {
      if (offset < edit.from || (offset === edit.from && stayAtStart)) break;
      if (offset < edit.to) return edit.from + delta;
      delta += edit.insert.length - (edit.to - edit.from);
    }
    return offset + delta;
  };
  return {
    edits,
    selections: selections.map((range) => {
      const [from, to] = bounds(range);
      const start = starts[lineAt(starts, from)]!;
      // A selection starting at column zero stays there. An empty cursor moves
      // past the first quote mark, except on a line that is already quoted.
      const stay = from === start && (from !== to || (!remove && text[start] === ">"));
      const a = map(from, stay);
      const b = map(to, from === to && stay);
      return range.anchor <= range.head ? { anchor: a, head: b } : { anchor: b, head: a };
    })
  };
}

function fenceFor(text: string, least = 1): string {
  return "`".repeat(Math.max(least, ...[...text.matchAll(/`+/g)].map((match) => match[0].length + 1)));
}

type Replacement = Edit & { left: number; right: number; backwards: boolean };

/** Turns replacements into edits and selections inside the new text. */
function finish(items: Replacement[]): Plan {
  const selections = new Map<Replacement, Range>();
  let delta = 0;
  let previous: Replacement | undefined;
  for (const item of [...items].sort((a, b) => a.from - b.from || a.to - b.to)) {
    if (previous && (item.from < previous.to || item.from === previous.from)) throw new Error("선택한 곳이 겹칩니다. 한 곳씩 선택해 주세요.");
    const a = item.from + delta + item.left;
    const b = item.from + delta + item.right;
    selections.set(item, item.backwards ? { anchor: b, head: a } : { anchor: a, head: b });
    delta += item.insert.length - (item.to - item.from);
    previous = item;
  }
  return { edits: items.map(({ from, to, insert }) => ({ from, to, insert })), selections: items.map((item) => selections.get(item)!) };
}

export function wrap(text: string, selections: Range[], kind: WrapKind, eol = "\n"): Plan {
  const starts = lineStarts(text);
  const breakBefore = (end: number) => (text.slice(0, end).endsWith("\r\n") ? 2 : 1);
  return finish(selections.map((range) => {
    let [from, to] = bounds(range);
    if (kind === "inline" && from === to) {
      // Without a selection, the inline code around the cursor is unwrapped.
      const start = starts[lineAt(starts, from)]!;
      const line = text.slice(start).split(/\r?\n/)[0]!;
      const column = from - start;
      const span = [...line.matchAll(/(?<!`)(`+)(?!`)([^\n]*?)\1(?!`)/g)].find((match) => match.index <= column && column <= match.index + match[0].length);
      if (span) {
        from = start + span.index;
        to = from + span[0].length;
      }
    }
    if (kind !== "inline" && from !== to) {
      // Block commands take whole lines. A selection that ends at the start of
      // the next line does not include that line.
      from = starts[lineAt(starts, from)]!;
      const last = lineAt(starts, to);
      if (to === starts[last] && to > from) to -= breakBefore(to);
      else {
        const next = starts[last + 1];
        to = next === undefined ? text.length : next - breakBefore(next);
      }
    }
    const body = text.slice(from, to);
    const done = (insert: string, left: number, right: number): Replacement => ({ from, to, insert, left, right, backwards: range.anchor > range.head });

    if (kind === "inline") {
      const marked = body.match(/^(`+)([\s\S]*?)\1$/);
      if (marked && !marked[2]!.includes(marked[1]!)) {
        const plain = marked[2]!.replace(/^ (.*) $/s, "$1");
        return done(plain, 0, plain.length);
      }
      if (body && text[from - 1] === "`" && text[to] === "`" && !body.includes("`")) {
        from -= 1;
        to += 1;
        return done(body, 0, body.length);
      }
      if (/[\r\n]/.test(body)) throw new Error("인라인 코드는 한 줄 안에서만 쓸 수 있습니다.");
      const fence = fenceFor(body);
      const pad = /^`|`$|^ | $/.test(body) ? " " : "";
      const left = fence.length + pad.length;
      return done(fence + pad + body + pad + fence, left, left + body.length);
    }
    if (kind === "codeblock") {
      const fence = fenceFor(body, 3);
      const left = fence.length + eol.length;
      return done(fence + eol + body + eol + fence, left, left + body.length);
    }
    if (kind === "details") {
      const before = `<details>${eol}<summary></summary>${eol}${eol}`;
      const left = body ? before.length : `<details>${eol}<summary>`.length;
      return done(`${before}${body}${eol}${eol}</details>${eol}${eol}`, left, body ? left + body.length : left);
    }
    const header = `> [!more]- 상세 설명${eol}`;
    const insert = header + body.split(/\r\n|\n|\r/).map((line) => `> ${line}`).join(eol);
    const left = header.length + 2;
    return done(insert, left, body ? insert.length : left);
  }));
}

/** Toggles `**` or `*` around the selection. */
export function emphasize(text: string, selections: Range[], mark: "**" | "*"): Plan {
  const size = mark.length;
  return finish(selections.map((range) => {
    let [from, to] = bounds(range);
    // "**text ** " is not bold, so spaces at the edges stay outside the marks.
    while (from < to && /\s/.test(text[from]!)) from += 1;
    while (to > from && /\s/.test(text[to - 1]!)) to -= 1;
    const body = text.slice(from, to);
    if (/\n[ \t]*\n/.test(body)) throw new Error("강조는 한 문단 안에서만 쓸 수 있습니다.");
    const backwards = range.anchor > range.head;
    // Counting the stars tells "*" apart from "**": 1 is italic, 2 bold, 3 both.
    const has = (stars: number) => (size === 2 ? stars >= 2 : stars % 2 === 1);
    const before = text.slice(0, from).match(/\**$/)![0].length;
    const after = text.slice(to).match(/^\**/)![0].length;
    if (body && has(Math.min(before, after))) return { from: from - size, to: to + size, insert: body, left: 0, right: body.length, backwards };
    const inside = Math.min(body.match(/^\**/)![0].length, body.match(/\**$/)![0].length);
    if (body.length > inside * 2 && has(inside)) return { from, to, insert: body.slice(size, -size), left: 0, right: body.length - size * 2, backwards };
    return { from, to, insert: mark + body + mark, left: size, right: size + body.length, backwards };
  }));
}

/**
 * Spaces that nest a list item under the item above it. "1. " needs three,
 * "- " two; fewer would leave the item on the same level.
 */
export function nestingWidth(lineText: string, previous: string | undefined): number {
  const item = /^(\s*)((?:[-*+]|\d+[.)])\s+)/;
  if (!item.test(lineText)) return 2;
  const above = previous?.match(item);
  const indent = lineText.match(/^\s*/)![0].length;
  return above && above[1]!.length >= indent ? above[1]!.length + above[2]!.length - indent : 2;
}

/**
 * Text that replaces an empty quote line when Enter ends the quote. Without the
 * blank line, Markdown would still count the next words as part of the quote.
 */
export function leaveQuote(lineText: string): string | null {
  const match = lineText.match(/^((?:\s*>)*\s*)>\s*$/);
  if (!match) return null;
  const outer = match[1]!;
  return `${outer.trimEnd()}\n${outer}`;
}

/** Puts an image in its own paragraph when it lands next to a heading or a sentence. */
export function placeImage(image: string, before: string, after: string): string {
  if (!before.trim() && after.trim()) return `${image}\n\n${before}`;
  const container = /^\s*(?:[-*+>|]|\d+[.)])/.test(before);
  return before.trim() && !after.trim() && !container ? `\n\n${image}` : image;
}
