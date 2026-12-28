/** Values offered at one place. The place is counted in the text before indentation is added. */
export type Choice = { line: number; column: number; options: string[] };
export type Template = { text: string; choices: Choice[] };

/**
 * Turns a VS Code snippet body into CodeMirror's syntax. Choices such as
 * `${1|a,b|}` and variables would otherwise be inserted as broken text.
 * Returns null for syntax Studio does not support, so it is never inserted wrongly.
 */
export function toTemplate(body: string, now = new Date()): Template | null {
  const pad = (value: number) => String(value).padStart(2, "0");
  const variables: Record<string, string> = {
    CURRENT_YEAR: String(now.getFullYear()),
    CURRENT_YEAR_SHORT: String(now.getFullYear()).slice(-2),
    CURRENT_MONTH: pad(now.getMonth() + 1),
    CURRENT_DATE: pad(now.getDate()),
    CURRENT_HOUR: pad(now.getHours()),
    CURRENT_MINUTE: pad(now.getMinutes()),
    CURRENT_SECOND: pad(now.getSeconds())
  };
  const choices: Choice[] = [];
  let hasEnd = false;
  let plainText = "";
  let text = "";
  let rest = body;
  while (rest) {
    const plain = rest.match(/^[^$\\{}#]+/)?.[0];
    if (plain) {
      text += plain;
      plainText += plain;
      rest = rest.slice(plain.length);
      continue;
    }
    const escaped = rest.match(/^\\([$}\\])/);
    if (escaped) {
      text += escaped[1] === "}" ? "\\}" : escaped[1];
      plainText += escaped[1];
      rest = rest.slice(2);
      continue;
    }
    if (rest[0] !== "$") {
      // CodeMirror reads "#{" as a field, and braces have to be escaped there.
      text += rest[0] === "{" || rest[0] === "}" ? `\\${rest[0]}` : rest[0];
      plainText += rest[0];
      rest = rest.slice(1);
      continue;
    }
    const stop = rest.match(/^\$(?:(\d+)|\{(\d+)(?::([^{}$\\]*)|\|((?:[^|{}$\\]|\\[,|\\])+)\|)?\})/);
    if (stop) {
      const field = Number(stop[1] ?? stop[2]);
      if (field === 0) hasEnd = true;
      const options = stop[4]?.split(/(?<!\\),/).map((option) => option.replace(/\\([,|\\])/g, "$1"));
      const lines = plainText.split("\n");
      if (options) choices.push({ line: lines.length - 1, column: lines.at(-1)!.length, options });
      const initial = options?.[0] ?? stop[3] ?? "";
      text += initial ? `\${${field}:${initial}}` : `\${${field}}`;
      plainText += initial;
      rest = rest.slice(stop[0].length);
      continue;
    }
    const variable = rest.match(/^\$(?:([A-Z_]+)|\{([A-Z_]+)\})/);
    const value = variable && variables[variable[1] ?? variable[2] ?? ""];
    if (variable && value) {
      text += value;
      plainText += value;
      rest = rest.slice(variable[0].length);
      continue;
    }
    if (/^\$(?![\w{])/.test(rest)) {
      text += "$";
      plainText += "$";
      rest = rest.slice(1);
      continue;
    }
    return null;
  }
  return { text: hasEnd ? text : `${text}\${0}`, choices };
}
