import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, type Range, StateEffect } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";

const released = StateEffect.define<null>();
const hide = Decoration.replace({});

class Bullet extends WidgetType {
  override eq(): boolean {
    return true;
  }
  toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-bullet";
    element.textContent = "•";
    return element;
  }
}
const bullet = Decoration.replace({ widget: new Bullet() });

const WIKILINK = /(!?)\[\[([^\]|\n]+)(\|[^\]\n]+)?\]\]/g;

/**
 * Hides Markdown marks on lines that are not being edited, the way Obsidian
 * does. Only the display changes. The text keeps every character.
 */
export function buildMarks(state: EditorState, ranges: readonly { from: number; to: number }[], editing: boolean): DecorationSet {
  const { doc } = state;
  const active = editing ? state.selection.ranges.map((range) => [doc.lineAt(range.from).from, doc.lineAt(range.to).to] as const) : [];
  const shown = (from: number, to: number) => active.some(([start, end]) => from <= end && to >= start);
  const found: Range<Decoration>[] = [];
  /** A mark is hidden with the space after it when `space` is set. */
  const hideMark = (from: number, to: number, space = false) => {
    const end = space ? to + doc.sliceString(to, doc.lineAt(to).to).match(/^[ \t]*/)![0].length : to;
    if (end > from) found.push(hide.range(from, end));
  };
  const quotes = new Map<number, number>();
  const tree = syntaxTree(state);

  for (const { from, to } of ranges) {
    tree.iterate({ from, to, enter: (node) => {
      const line = doc.lineAt(node.from);
      const single = node.to <= line.to;
      switch (node.name) {
        case "FencedCode": case "CodeBlock": case "HTMLBlock": case "Table":
          // Quoted code still has marks, but nothing else in here is one.
          return node.name === "FencedCode";
        case "HeaderMark":
          // The underline of a heading is a line of its own, and a mark without text is all there is to see.
          if (!shown(line.from, line.to) && node.from === line.from + line.text.search(/\S/) && line.text.slice(node.to - line.from).trim()) hideMark(node.from, node.to, true);
          return;
        case "EmphasisMark": case "StrikethroughMark":
          if (!shown(line.from, line.to)) hideMark(node.from, node.to);
          return;
        case "CodeMark":
          if (node.node.parent?.name === "InlineCode" && !shown(line.from, line.to)) hideMark(node.from, node.to);
          return;
        case "InlineCode":
          // Without its backticks the code needs another sign.
          if (single && !shown(line.from, line.to)) found.push(Decoration.mark({ class: "cm-live-code" }).range(node.from, node.to));
          return;
        case "Escape":
          if (!shown(line.from, line.to)) hideMark(node.from, node.from + 1);
          return;
        case "QuoteMark":
          if (shown(line.from, line.to)) return;
          hideMark(node.from, node.to);
          if (doc.sliceString(node.to, node.to + 1) === " ") hideMark(node.to, node.to + 1);
          quotes.set(line.from, (quotes.get(line.from) ?? 0) + 1);
          return;
        case "ListMark":
          if (node.to - node.from === 1 && !shown(line.from, line.to) && !/^[ \t]+\[[ xX]\]/.test(line.text.slice(node.to - line.from))) found.push(bullet.range(node.from, node.to));
          return;
        case "Link": {
          const url = node.node.getChild("URL");
          const marks = node.node.getChildren("LinkMark");
          if (!url || marks.length < 4 || !single || shown(line.from, line.to) || marks[1]!.from === marks[0]!.to) return;
          // A linked picture has no words that could stand for it.
          if (node.node.getChild("Image")) return;
          hideMark(marks[0]!.from, marks[0]!.to);
          hideMark(marks[1]!.from, node.to);
          found.push(Decoration.mark({ class: "cm-live-link", attributes: { title: doc.sliceString(url.from, url.to) } }).range(marks[0]!.to, marks[1]!.from));
        }
      }
    } });

    for (let position = from; position <= to;) {
      const line = doc.lineAt(position);
      position = line.to + 1;
      if (!line.text.includes("[[") || shown(line.from, line.to)) continue;
      for (const match of line.text.matchAll(WIKILINK)) {
        const start = line.from + match.index;
        // Images stay as they are written; the preview shows them.
        if (match[1] || insideCode(state, start + 2)) continue;
        hideMark(start, start + 2 + (match[3] ? match[2]!.length + 1 : 0));
        hideMark(start + match[0].length - 2, start + match[0].length);
      }
    }
  }
  for (const [start, depth] of quotes) found.push(Decoration.line({ class: "cm-live-quote", attributes: { style: `--depth: ${depth}` } }).range(start));
  return Decoration.set(found, true);
}

function insideCode(state: EditorState, position: number): boolean {
  for (let node: { name: string; parent: unknown } | null = syntaxTree(state).resolveInner(position, 1); node; node = node.parent as typeof node) {
    if (/Code|HTML|Comment|Frontmatter/.test(node.name)) return true;
  }
  return false;
}

const plugin = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  /** While the mouse is down the text must not move under it. */
  pressed = false;
  readonly view: EditorView;
  readonly release = () => {
    if (!this.pressed) return;
    this.pressed = false;
    this.view.dispatch({ effects: released.of(null) });
  };

  constructor(view: EditorView) {
    this.view = view;
    this.decorations = buildMarks(view.state, view.visibleRanges, view.hasFocus);
    addEventListener("mouseup", this.release);
    addEventListener("dragend", this.release);
  }

  update(update: ViewUpdate): void {
    const done = update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(released)));
    if (this.pressed && !done && !update.docChanged) return;
    if (update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged || done || syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.decorations = buildMarks(update.state, update.view.visibleRanges, update.view.hasFocus);
    }
  }

  destroy(): void {
    removeEventListener("mouseup", this.release);
    removeEventListener("dragend", this.release);
  }
}, {
  decorations: (value) => value.decorations,
  eventHandlers: {
    mousedown(event) {
      if (event.button === 0) this.pressed = true;
    }
  }
});

export const liveMarks: Extension = [plugin, EditorView.theme({
  ".cm-bullet": { display: "inline-block", minWidth: "0.5em", color: "var(--accent)", textAlign: "center", transform: "scale(1.5)" },
  ".cm-live-code": { padding: "2px 4px", borderRadius: "4px", backgroundColor: "var(--surface-2)", color: "var(--heading)" },
  ".cm-live-link": { textDecoration: "underline", textDecorationThickness: "1px", textUnderlineOffset: "3px" },
  ".cm-line.cm-live-quote": {
    paddingLeft: "calc(10px + var(--depth) * 14px)",
    backgroundImage: "repeating-linear-gradient(90deg, var(--control-border) 0 3px, transparent 3px 14px)",
    backgroundPosition: "10px 0", backgroundRepeat: "no-repeat", backgroundSize: "calc(var(--depth) * 14px) 100%"
  }
})];
