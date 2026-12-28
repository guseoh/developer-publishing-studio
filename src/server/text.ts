import { createHash } from "node:crypto";
import { diffArrays } from "diff";
import { StudioError } from "./errors.ts";

const BOM = "\uFEFF";

export function hashBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Decodes a file without silently replacing bytes that are not valid UTF-8. */
export function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new StudioError(422, "not-utf8", "UTF-8이 아닌 파일이라 열지 않았습니다. 원본이 손상되지 않도록 다른 편집기에서 UTF-8로 바꿔 주세요.");
  }
}

export function toEditorText(raw: string): string {
  return (raw.startsWith(BOM) ? raw.slice(1) : raw).replace(/\r\n?/g, "\n");
}

type Line = { text: string; eol: string };

function splitLines(raw: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const match of raw.matchAll(/\r\n|\n|\r/g)) {
    lines.push({ text: raw.slice(start, match.index), eol: match[0] });
    start = match.index + match[0].length;
  }
  lines.push({ text: raw.slice(start), eol: "" });
  return lines;
}

/**
 * Puts edited text back into the file's own format: every line that was not
 * edited keeps its exact bytes, and new lines use the file's main line ending.
 */
export function restoreFormat(originalRaw: string, edited: string): string {
  const bom = originalRaw.startsWith(BOM) ? BOM : "";
  const original = splitLines(originalRaw.slice(bom.length));
  const counts = new Map<string, number>();
  for (const line of original) if (line.eol) counts.set(line.eol, (counts.get(line.eol) ?? 0) + 1);
  const main = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "\n";
  const editedLines = edited.split("\n");
  if (counts.size <= 1) return bom + editedLines.join(main);

  const output: string[] = [];
  let from = 0;
  let to = 0;
  const push = (text: string, eol: string) => {
    to += 1;
    output.push(text, to === editedLines.length ? "" : eol);
  };
  for (const part of diffArrays(original.map((line) => line.text), editedLines)) {
    if (part.removed) {
      from += part.count;
    } else if (part.added) {
      for (const text of part.value) push(text, main);
    } else {
      for (const text of part.value) push(text, original[from++]?.eol || main);
    }
  }
  // "\r" followed by a kept "\n" would read as one line break. Content always
  // wins over the original line endings.
  const restored = output.join("");
  return bom + (toEditorText(restored) === edited ? restored : editedLines.join(main));
}
