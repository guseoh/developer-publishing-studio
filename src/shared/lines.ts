/** How many lines the front matter takes. 0 when there is none, or no text after it. */
export function infoLines(source: string): number {
  const match = source.match(/^---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*\r?\n/);
  return match ? match[0].split("\n").length - 1 : 0;
}

/** Lines are counted from the start of the text. The front matter is a form and has none. */
export function lineLabel(line: number, info = 0): string {
  return line > info ? `${line - info}줄` : "글 정보";
}
