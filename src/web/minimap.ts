import type { EditorView } from "@codemirror/view";
import { infoEnd } from "./hidden-info.ts";

type Kind = "text" | "heading" | "code" | "quote" | "image";
type Row = { text: string; kind: Kind };
export type Layout = { rows: Row[]; /** The first row of each line, and one more for the end. */ starts: number[]; /** The document line before the first one shown. */ before: number };

const ROW = 3.6;
const FONT = 2.15;
const PADDING = 6;
/** Half-width characters in one row, about as many as the editor shows. */
const COLUMNS = 96;

const wide = (char: string) => char.charCodeAt(0) >= 0x1100;

function wrap(text: string): string[] {
  const rows: string[] = [];
  let row = "";
  let width = 0;
  for (const char of text) {
    const size = wide(char) ? 2 : 1;
    if (width + size > COLUMNS) {
      rows.push(row);
      row = "";
      width = 0;
    }
    row += char;
    width += size;
  }
  return [...rows, row];
}

/** Lines the way the map draws them, without the first `before` ones. */
export function layoutMap(lines: string[], before = 0): Layout {
  const rows: Row[] = [];
  const starts: number[] = [];
  let fence = "";
  for (const line of lines.slice(before)) {
    starts.push(rows.length);
    const mark = line.match(/^[> \t]*(`{3,}|~{3,})/)?.[1] ?? "";
    const kind: Kind = fence || mark ? "code"
      : /^#{1,6}\s/.test(line) ? "heading"
      : /^\s*!\[/.test(line) ? "image"
      : /^\s*>/.test(line) ? "quote" : "text";
    if (!fence) fence = mark;
    else if (mark.startsWith(fence)) fence = "";
    for (const text of wrap(line)) rows.push({ text, kind });
  }
  starts.push(rows.length);
  return { rows, starts, before };
}

/** Rows above a place in the document. `line` is a line number with how far into the line as a fraction. */
export function rowAt({ starts, before }: Layout, line: number): number {
  const index = Math.min(Math.max(line - 1 - before, 0), starts.length - 1);
  const whole = Math.min(Math.floor(index), starts.length - 2);
  return starts[whole]! + (index - whole) * (starts[whole + 1]! - starts[whole]!);
}

/** The line that a row belongs to. */
export function lineAt({ starts, before }: Layout, row: number): number {
  let low = 0;
  let high = starts.length - 2;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (starts[middle]! <= row) low = middle;
    else high = middle - 1;
  }
  return before + low + 1;
}

type Options = {
  canvas: HTMLCanvasElement;
  /** The element that scrolls. */
  sheet: HTMLElement;
  view: EditorView;
  /** The lines at the top and the bottom of the sheet, with fractions. */
  range: () => { top: number; bottom: number };
  goTo: (line: number) => void;
};

/** A small picture of the whole text beside it, with the part on screen marked. */
export class Minimap {
  readonly #options: Options;
  readonly #abort = new AbortController();
  readonly #resize: ResizeObserver;
  #layout: Layout;
  #frame = 0;
  #drag: { y: number; top: number } | null = null;
  /** Where things were drawn last, in CSS pixels. */
  #drawn = { shift: 0, boxTop: 0, boxHeight: 0, travel: 1 };

  constructor(options: Options) {
    this.#options = options;
    this.#layout = this.#read();
    const { canvas, sheet } = options;
    const { signal } = this.#abort;
    sheet.addEventListener("scroll", this.redraw, { passive: true, signal });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", this.redraw, { signal });
    canvas.addEventListener("pointerdown", (event) => this.#press(event), { signal });
    canvas.addEventListener("pointermove", (event) => this.#move(event), { signal });
    canvas.addEventListener("lostpointercapture", () => {
      this.#drag = null;
    }, { signal });
    canvas.addEventListener("wheel", (event) => sheet.scrollBy({ top: event.deltaY }), { passive: true, signal });
    this.#resize = new ResizeObserver(this.redraw);
    this.#resize.observe(canvas);
  }

  /** The text changed. */
  refresh(): void {
    this.#layout = this.#read();
    this.redraw();
  }

  readonly redraw = (): void => {
    this.#frame ||= requestAnimationFrame(() => {
      this.#frame = 0;
      this.#draw();
    });
  };

  destroy(): void {
    cancelAnimationFrame(this.#frame);
    this.#abort.abort();
    this.#resize.disconnect();
  }

  #read(): Layout {
    const { doc } = this.#options.view.state;
    const end = infoEnd(doc);
    return layoutMap(doc.toString().split("\n"), end ? doc.lineAt(end).number : 0);
  }

  #draw(): void {
    const { canvas, sheet, range } = this.#options;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const scale = devicePixelRatio;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext("2d")!;
    context.scale(scale, scale);
    const style = getComputedStyle(canvas);
    const color = (name: string) => style.getPropertyValue(`--map-${name}`);

    const { rows } = this.#layout;
    const total = rows.length * ROW + 2 * PADDING;
    const scrollable = sheet.scrollHeight - sheet.clientHeight;
    const shift = Math.max(0, total - height) * (scrollable > 0 ? Math.min(1, sheet.scrollTop / scrollable) : 0);
    const { top, bottom } = range();
    const boxTop = PADDING + rowAt(this.#layout, top) * ROW - shift;
    const boxHeight = Math.max(18, (rowAt(this.#layout, bottom) - rowAt(this.#layout, top)) * ROW);
    this.#drawn = { shift, boxTop, boxHeight, travel: Math.max(1, Math.min(total, height) - boxHeight) };

    context.fillStyle = style.getPropertyValue("--map-box");
    context.fillRect(0, boxTop, width, boxHeight);
    context.textBaseline = "middle";
    const first = Math.max(0, Math.floor((shift - PADDING) / ROW));
    const last = Math.min(rows.length, Math.ceil((shift + height) / ROW));
    for (let index = first; index < last; index += 1) {
      const { text, kind } = rows[index]!;
      if (!text.trim()) continue;
      const heading = kind === "heading";
      context.font = `${heading ? "700 " : ""}${heading ? FONT * 1.5 : FONT}px ${style.getPropertyValue(kind === "code" ? "--font-mono" : "--font-ui")}`;
      context.fillStyle = color(kind);
      context.fillText(text, 8, PADDING + (index + 0.5) * ROW - shift);
    }
  }

  #press(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    const { canvas, sheet, goTo } = this.#options;
    const y = event.offsetY;
    const { shift, boxTop, boxHeight } = this.#drawn;
    if (y < boxTop || y > boxTop + boxHeight) goTo(lineAt(this.#layout, (y + shift - PADDING) / ROW));
    canvas.setPointerCapture(event.pointerId);
    this.#drag = { y: event.clientY, top: sheet.scrollTop };
  }

  #move(event: PointerEvent): void {
    if (!this.#drag) return;
    const { sheet } = this.#options;
    const distance = event.clientY - this.#drag.y;
    if (!distance) return;
    sheet.scrollTop = this.#drag.top + (distance / this.#drawn.travel) * (sheet.scrollHeight - sheet.clientHeight);
  }
}
