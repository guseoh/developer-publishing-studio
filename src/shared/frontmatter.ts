import { type Document, isMap, isScalar, isSeq, type Node, type Pair, parseDocument, type Scalar, type YAMLMap } from "yaml";

/** "text" may hold any single line. `undefined` removes the entry. */
export type Value = string | number | boolean | string[] | Record<string, string> | undefined;
export type FieldKind = "text" | "date" | "number" | "boolean" | "list" | "map";
export type Info = {
  /** Set when the form cannot be used; the text editor still can. */
  locked?: string;
  values: Record<string, unknown>;
};

type Block = { start: number; yaml: string; document: Document.Parsed; map: YAMLMap<Node, Node | null> };
type Entry = Pair<Node, Node | null>;

export class LockedError extends Error {}

function readBlock(source: string): Block {
  const match = source.match(/^---[ \t]*\n([\s\S]*?\n)?---[ \t]*(?:\n|$)/);
  if (!match) throw new LockedError("글 맨 위에 글 정보(--- 로 감싼 부분)가 없습니다.");
  const yaml = match[1] ?? "";
  const start = source.indexOf("\n") + 1;
  const document = parseDocument(yaml);
  if (document.errors.length) throw new LockedError("글 정보의 YAML 형식이 올바르지 않습니다. 원문에서 고치면 다시 쓸 수 있습니다.");
  if (!isMap(document.contents)) throw new LockedError("글 정보에 항목이 없습니다.");
  return { start, yaml, document, map: document.contents as unknown as YAMLMap<Node, Node | null> };
}

export function readInfo(source: string): Info {
  try {
    return { values: readBlock(source).document.toJS() as Record<string, unknown> };
  } catch (error) {
    if (error instanceof LockedError) return { locked: error.message, values: {} };
    throw error;
  }
}

/** Whether the form can show and change this value without losing anything. */
export function fits(value: unknown, kind: FieldKind): boolean {
  if (value === undefined || value === null) return true;
  switch (kind) {
    case "text": return (typeof value === "string" && !value.trim().includes("\n")) || typeof value === "number";
    case "date": return value === "" || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value));
    case "number": return typeof value === "number";
    case "boolean": return typeof value === "boolean";
    case "list": return Array.isArray(value) && value.every((item) => fits(item, "text") && item !== null);
    case "map": return typeof value === "object" && !Array.isArray(value) && Object.values(value).every((item) => fits(item, "text") && item !== null);
  }
}

/**
 * Changes one entry and leaves every other character alone. New entries go
 * where `order` puts them, next to the entries that already exist.
 */
export function setField(source: string, key: string, value: Value, { order = [], date = false }: { order?: string[]; date?: boolean } = {}): string {
  const block = readBlock(source);
  const { yaml, map } = block;
  const pair = map.items.find((item) => isScalar(item.key) && item.key.value === key);
  const next = date && value ? setDate(yaml, map, pair, key, String(value), order)
    : pair ? changeEntry(yaml, pair, key, value)
    : value === undefined ? yaml : addEntry(yaml, map, entryText(key, value), key, order);
  const result = source.slice(0, block.start) + next + source.slice(block.start + yaml.length);

  // The text was edited by position. Reading it back proves that only this entry changed.
  const before = block.document.toJS() as Record<string, unknown>;
  const after = readInfo(result);
  const expected = { ...before, [key]: value };
  if (value === undefined) delete expected[key];
  if (after.locked || !same(after.values, expected)) throw new LockedError("이 항목은 원문에서 고쳐 주세요.");
  return result;
}

/** Dates are written without quotes, because Astro reads quoted ones as text. */
function setDate(yaml: string, map: YAMLMap<Node, Node | null>, pair: Entry | undefined, key: string, value: string, order: string[]): string {
  if (!pair) return addEntry(yaml, map, `${key}: ${value}\n`, key, order);
  const range = pair.value?.range;
  if (!range || range[0] === range[1]) {
    const colon = yaml.indexOf(":", pair.key.range![1]) + 1;
    return `${yaml.slice(0, colon)} ${value}${yaml.slice(colon)}`;
  }
  return yaml.slice(0, range[0]) + value + yaml.slice(range[1]);
}

function changeEntry(yaml: string, pair: Entry, key: string, value: Value): string {
  const node = pair.value;
  const [from, to] = entryLines(yaml, pair);
  if (value === undefined) return yaml.slice(0, from) + yaml.slice(to);
  if (typeof value !== "object" && isScalar(node) && node.range) {
    if (node.value === value) return yaml;
    // An empty value has no text of its own, only a place after the colon.
    if (node.range[0] === node.range[1]) {
      const colon = yaml.indexOf(":", pair.key.range![1]) + 1;
      return `${yaml.slice(0, colon)} ${scalar(value)}${yaml.slice(colon)}`;
    }
    return yaml.slice(0, node.range[0]) + scalar(value, node) + yaml.slice(node.range[1]);
  }
  if (Array.isArray(value) && isSeq(node) && !node.flow && value.length > 0) {
    const edited = changeList(yaml, node.items as Node[], value);
    if (edited !== null) return edited;
  }
  if (typeof value === "object" && !Array.isArray(value) && isMap(node) && !node.flow) {
    const items = node.items as Entry[];
    const keys = Object.keys(value);
    if (keys.length === items.length && items.every((item, index) => isScalar(item.key) && String(item.key.value) === keys[index] && isScalar(item.value) && item.value.range)) {
      return items.reduceRight((text, item) => {
        const current = item.value as Scalar;
        const wanted = value[String((item.key as Scalar).value)]!;
        return current.value === wanted ? text : text.slice(0, current.range![0]) + scalar(wanted, current) + text.slice(current.range![1]);
      }, yaml);
    }
  }
  return yaml.slice(0, from) + entryText(key, value) + yaml.slice(to);
}

/** Edits a block list item by item, so unchanged lines and their style stay. */
function changeList(yaml: string, items: Node[], value: string[]): string | null {
  if (!items.length || !items.every((item) => isScalar(item) && item.range)) return null;
  const old = items.map((item) => String((item as Scalar).value));
  let head = 0;
  while (head < old.length && head < value.length && old[head] === value[head]) head += 1;
  let tail = 0;
  while (tail < Math.min(old.length, value.length) - head && old[old.length - 1 - tail] === value[value.length - 1 - tail]) tail += 1;

  const changed = value.slice(head, value.length - tail);
  const replaced = items.slice(head, items.length - tail);
  const lineOf = (node: Node): [number, number] => [yaml.lastIndexOf("\n", node.range![0] - 1) + 1, endOfLine(yaml, node.range![1])];
  const first = items[0]!;
  const prefix = yaml.slice(lineOf(first)[0], first.range![0]);
  if (!/^\s*-\s+$/.test(prefix)) return null;

  const edits: [number, number, string][] = [];
  const both = Math.min(changed.length, replaced.length);
  for (let index = 0; index < both; index += 1) {
    const node = replaced[index] as Scalar;
    edits.push([node.range![0], node.range![1], scalar(changed[index]!, node)]);
  }
  for (const node of replaced.slice(both)) edits.push([...lineOf(node), ""]);
  if (changed.length > both) {
    const before = items[head + both - 1];
    const at = before ? lineOf(before)[1] : lineOf(first)[0];
    const lines = changed.slice(both).map((item) => `${prefix}${scalar(item)}\n`).join("");
    edits.push([at, at, lines]);
  }
  return edits.sort((a, b) => b[0] - a[0] || b[1] - a[1]).reduce((text, [from, to, insert]) => text.slice(0, from) + insert + text.slice(to), yaml);
}

function addEntry(yaml: string, map: YAMLMap<Node, Node | null>, text: string, key: string, order: string[]): string {
  const rank = (pair: Entry) => (isScalar(pair.key) ? order.indexOf(String(pair.key.value)) : -1);
  const own = order.indexOf(key);
  const before = map.items.filter((pair) => rank(pair) >= 0 && rank(pair) < own).sort((a, b) => rank(b) - rank(a))[0] ?? map.items.at(-1);
  const at = before ? entryLines(yaml, before)[1] : 0;
  return yaml.slice(0, at) + text + yaml.slice(at);
}

function entryText(key: string, value: Value): string {
  if (Array.isArray(value)) return value.length ? `${key}:\n${value.map((item) => `  - ${scalar(item)}\n`).join("")}` : `${key}: []\n`;
  if (typeof value === "object") return `${key}:\n${Object.entries(value).map(([name, item]) => `  ${scalar(name)}: ${scalar(item, null, true)}\n`).join("")}`;
  return `${key}: ${scalar(value ?? "", null, key === "title" || key === "description")}\n`;
}

/** From the start of the entry's first line to the start of the line after it. */
function entryLines(yaml: string, pair: Entry): [number, number] {
  const from = yaml.lastIndexOf("\n", pair.key.range![0] - 1) + 1;
  return [from, endOfLine(yaml, lastOffset(pair))];
}

function lastOffset(pair: Entry): number {
  const node = pair.value;
  if (isMap(node) && !node.flow && node.items.length) return lastOffset(node.items.at(-1) as Entry);
  if (isSeq(node) && !node.flow && node.items.length) {
    const last = node.items.at(-1) as Node;
    return isMap(last) && last.items.length ? lastOffset(last.items.at(-1) as Entry) : last.range![1];
  }
  // A block scalar ("|" or ">") ends after its own line break.
  if (isScalar(node) && (node.type === "BLOCK_LITERAL" || node.type === "BLOCK_FOLDED")) return Math.max(node.range![0], node.range![1] - 1);
  return Math.max(pair.key.range![1], node?.range?.[1] ?? 0);
}

function endOfLine(yaml: string, offset: number): number {
  const end = yaml.indexOf("\n", offset);
  return end < 0 ? yaml.length : end + 1;
}

/** Keeps the quotes the author used, and adds them only where YAML needs them. */
function scalar(value: string | number | boolean, previous: Scalar | null = null, quoted = false): string {
  if (typeof value !== "string") return String(value);
  if (previous?.type === "QUOTE_SINGLE") return `'${value.replaceAll("'", "''")}'`;
  if (previous?.type === "QUOTE_DOUBLE" || quoted || !plainIsSafe(value)) return JSON.stringify(value);
  return value;
}

function plainIsSafe(value: string): boolean {
  if (!value || value !== value.trim() || /[\n\t]/.test(value) || /^[\s\-?:,[\]{}#&*!|>'"%@`=<]/.test(value) || /: |:$| #/.test(value)) return false;
  // Astro's parser also reads these as dates, numbers or booleans.
  if (/^[\d.+-][\d\s.:_,eoxTZ+-]*$/i.test(value) || /^(y|n|yes|no|on|off|true|false|null|~)$/i.test(value)) return false;
  const document = parseDocument(`- ${value}\n`);
  return document.errors.length === 0 && same(document.toJS(), [value]);
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
