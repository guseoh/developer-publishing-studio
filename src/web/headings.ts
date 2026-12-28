import GithubSlugger from "github-slugger";

export type Heading = { line: number; depth: number; text: string; id: string };

/** Headings with the ids Astro gives them, for jumping inside the preview. */
export function findHeadings(source: string): Heading[] {
  const slugger = new GithubSlugger();
  const lines = source.split("\n");
  const headings: Heading[] = [];
  let index = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) index = end + 1;
  }
  let fence: string | null = null;
  for (; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker?.[1]?.startsWith(fence) && !marker[2]?.trim()) fence = null;
      continue;
    }
    if (marker?.[1]) {
      fence = marker[1];
      continue;
    }
    const match = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/);
    if (!match?.[1] || !match[2]) continue;
    const text = match[2]
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(`+)(.+?)\1/g, "$2")
      .replace(/(\*\*|__)(.+?)\1/g, "$2")
      .replace(/(?<![\w*])\*([^*]+)\*(?![\w*])/g, "$1")
      .replace(/~~(.+?)~~/g, "$1");
    headings.push({ line: index + 1, depth: match[1].length, text, id: slugger.slug(text) });
  }
  return headings;
}
