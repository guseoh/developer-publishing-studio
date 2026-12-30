import { Chunk } from "@codemirror/merge";
import { Text } from "@codemirror/state";
import { defaultKeymap, history, historyKeymap, historyField, indentLess, indentMore } from "@codemirror/commands";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { yamlFrontmatter } from "@codemirror/lang-yaml";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorSelection, EditorState, type Extension, Prec, StateEffect, StateField, Transaction } from "@codemirror/state";
import { Decoration, drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, MatchDecorator, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { Issue } from "../shared/types.ts";
import { assist, contextAt, type Suggestions } from "./assist.ts";
import { emphasize, leaveQuote, nestingWidth, placeImage, type Plan, quote, type Range, wrap } from "./edits.ts";
import { byStudio, hiddenInfo, hideInfo, infoEnd, textStart } from "./hidden-info.ts";
import { liveMarks } from "./live-marks.ts";
import { Minimap } from "./minimap.ts";
import type { CommandId } from "./shortcuts.ts";

/** Marks a change that came from the disk, not from typing. */
const fromDisk = Annotation.define<boolean>();

const highlight = HighlightStyle.define([
  { tag: [t.heading1, t.heading2], fontSize: "1.28em", lineHeight: "1.4", fontWeight: "700", color: "var(--heading)" },
  { tag: t.heading3, fontSize: "1.14em", lineHeight: "1.4", fontWeight: "700", color: "var(--heading)" },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: "700", color: "var(--heading)" },
  { tag: t.strong, fontWeight: "700", color: "var(--heading)" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.monospace, fontFamily: "var(--font-mono)", fontSize: "0.9em" },
  { tag: [t.link, t.url], color: "var(--link)" },
  { tag: t.quote, color: "var(--ink)" },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator, t.labelName], color: "var(--faint)" },
  { tag: t.definition(t.propertyName), color: "var(--link)" },
  { tag: t.comment, color: "var(--faint)" }
]);

// The blog's own syntax is only coloured. It is never rewritten.
const blogSyntax = new MatchDecorator({
  regexp: /!?\[\[[^\]\n]+\]\]|(?<=^(?:> ?)+)\[![\w-]+\][+-]?/g,
  decoration: Decoration.mark({ class: "cm-blog-syntax" })
});
const blogSyntaxPlugin = ViewPlugin.define((view) => ({
  decorations: blogSyntax.createDeco(view),
  update(update: ViewUpdate) {
    this.decorations = blogSyntax.updateDeco(update, this.decorations);
  }
}), { decorations: (plugin) => plugin.decorations });

const theme = EditorView.theme({
  "&": { fontSize: "var(--editor-size)", backgroundColor: "transparent", color: "var(--ink)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-ui)", lineHeight: "1.8", overflow: "auto" },
  ".cm-content": { padding: "12px 0", caretColor: "var(--accent)" },
  ".cm-line": { padding: "0 10px" },
  ".cm-cursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "var(--faint)", fontFamily: "var(--font-mono)", fontSize: "0.74em" },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "34px", padding: "0 6px 0 4px" },
  ".cm-gutter-lint": { width: "18px" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  "&.cm-focused .cm-activeLine": { backgroundColor: "var(--active-line)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--ink)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--selection)" },
  ".cm-selectionMatch": { backgroundColor: "var(--selection-match)" },
  ".cm-blog-syntax": { color: "var(--accent-strong)", backgroundColor: "var(--accent-soft)", borderRadius: "3px" },
  ".cm-panels": { backgroundColor: "var(--surface)", color: "var(--ink)", borderColor: "var(--border)" },
  ".cm-panels-top": { border: "1px solid var(--border)", borderRadius: "8px" },
  ".cm-panel.cm-search": { padding: "8px 28px 8px 12px", fontFamily: "var(--font-ui)", fontSize: "13px" },
  ".cm-panel.cm-search [name=close]": { fontSize: "18px", padding: "0 8px", color: "var(--muted)" },
  ".cm-textfield": { backgroundColor: "var(--bg)", border: "1px solid var(--control-border)", borderRadius: "5px", padding: "3px 7px", fontSize: "13px" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "var(--surface-2)", border: "1px solid var(--control-border)", borderRadius: "5px", color: "var(--ink)", fontSize: "13px" },
  ".cm-searchMatch": { backgroundColor: "var(--search)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--search-active)" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { maxHeight: "300px", minWidth: "260px", fontFamily: "var(--font-ui)" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { display: "flex", gap: "12px", alignItems: "baseline", padding: "4px 10px" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--accent-soft)", color: "var(--heading)" },
  ".cm-completionLabel": { overflow: "hidden", textOverflow: "ellipsis" },
  ".cm-completionMatchedText": { textDecoration: "none", color: "var(--accent-strong)", fontWeight: "650" },
  ".cm-completionDetail": { flex: "1", marginLeft: "0", overflow: "hidden", color: "var(--muted)", fontStyle: "normal", textAlign: "right", textOverflow: "ellipsis" },
  ".cm-snippetField": { backgroundColor: "var(--accent-soft)" },
  ".cm-tooltip": { backgroundColor: "var(--surface)", border: "1px solid var(--border)", borderRadius: "8px", boxShadow: "var(--shadow)", color: "var(--ink)", fontSize: "13px" }
});

/** The editor grows with its text, and the sheet around it scrolls the title along. */
const onSheet = EditorView.theme({
  ".cm-scroller": { overflow: "visible" },
  ".cm-content": { padding: "12px 0 45vh", minHeight: "60vh" },
  ".cm-gutters": { width: "var(--margin)", justifyContent: "flex-end" }
});

const phrases = EditorState.phrases.of({
  Find: "찾기", Replace: "바꾸기", next: "다음", previous: "이전", all: "모두 선택", "match case": "대소문자", regexp: "정규식", "by word": "단어 단위",
  replace: "바꾸기", "replace all": "모두 바꾸기", close: "닫기", "current match": "현재 결과", "on line": "줄", "replaced $ matches": "$개를 바꿨습니다", Completions: "제안"
});

/** Counts from the start of the text. The front matter is shown as a form and has no numbers. */
const textNumbers = lineNumbers({
  formatNumber: (number, { doc }) => {
    const end = infoEnd(doc);
    const text = number - (end ? doc.lineAt(end).number : 0);
    return text > 0 ? String(text) : "";
  }
});

/** Settings shared by the editor and the read-only comparison view. */
export const baseExtensions: Extension = [
  yamlFrontmatter({ content: markdown({ base: markdownLanguage }) }),
  syntaxHighlighting(highlight), blogSyntaxPlugin, theme, EditorView.lineWrapping, textNumbers, phrases
];

/** What a post needs to be shown again the way it was left. */
export type ReadingPosition = {
  /** How far the sheet was scrolled, for as long as the form above the text shows. */
  scrollTop: number;
  /** The first line on screen and how many pixels of it were out of sight. */
  top: { pos: number; hidden: number } | null;
};

export type Left = ReadingPosition & {
  /** The text, the selection and the undo history. */
  state: unknown;
};

const KEPT = { history: historyField };

type Hooks = {
  onEdit: (text: string) => void;
  onLine: (line: number, column: number) => void;
  onFiles: (files: File[]) => void;
  suggestions: () => Suggestions;
};

const EDITS: Partial<Record<CommandId, (text: string, selections: Range[]) => Plan>> = {
  bold: (text, selections) => emphasize(text, selections, "**"),
  italic: (text, selections) => emphasize(text, selections, "*"),
  inline: (text, selections) => wrap(text, selections, "inline"),
  codeblock: (text, selections) => wrap(text, selections, "codeblock"),
  details: (text, selections) => wrap(text, selections, "details"),
  quote: (text, selections) => quote(text, selections),
  unquote: (text, selections) => quote(text, selections, true)
};

/** Enter on an empty quote line leaves the quote. */
function endQuote(view: EditorView): boolean {
  const { main, ranges } = view.state.selection;
  const line = view.state.doc.lineAt(main.head);
  const insert = ranges.length === 1 && main.empty && main.head === line.to ? leaveQuote(line.text) : null;
  if (insert === null || contextAt(view.state, main.head) !== "text") return false;
  view.dispatch({ changes: { from: line.from, to: line.to, insert }, selection: { anchor: line.from + insert.length }, scrollIntoView: true, userEvent: "input" });
  return true;
}

/** Tab indents a list item far enough to belong to the item above it. */
function indentItem(view: EditorView): boolean {
  const { state } = view;
  const { main } = state.selection;
  const line = state.doc.lineAt(main.head);
  const width = nestingWidth(line.text, line.number > 1 ? state.doc.line(line.number - 1).text : undefined);
  if (state.selection.ranges.length > 1 || state.doc.lineAt(main.anchor).number !== line.number || width === 2) return indentMore(view);
  view.dispatch({ changes: { from: line.from, insert: " ".repeat(width) }, userEvent: "input.indent" });
  return true;
}

// Keep line positions valid between a document change and the next Git response.
function lineDecorations() {
  const set = StateEffect.define<typeof Decoration.none>();
  const field = StateField.define({
    create: () => Decoration.none,
    update(value, transaction) {
      for (const effect of transaction.effects) {
        if (effect.is(set)) return effect.value;
      }
      return transaction.docChanged ? value.map(transaction.changes) : value;
    },
    provide: field => EditorView.decorations.from(field)
  });
  return { set, field };
}

export class MarkdownEditor {
  readonly view: EditorView;

  readonly #sheet: HTMLElement;
  readonly #annotation = lineDecorations();

  annotate(line: number, label: string) {
    const doc = this.view.state.doc;
    const mark = label && line > 0 && line <= doc.lines
      ? [Decoration.line({ attributes: { "data-author": label } }).range(doc.line(line).from)] : [];
    this.view.dispatch({ effects: this.#annotation.set.of(Decoration.set(mark)) });
  }

  readonly #changes = lineDecorations();

  headRange(source: string): string | null {
    const { doc, selection } = this.view.state;
    const { from, to } = selection.main;
    const first = doc.lineAt(from);
    const last = doc.lineAt(Math.max(from, to - 1));
    const base = Text.of(source.split(/\r?\n/));
    let offset = 0;
    for (const chunk of Chunk.build(base, doc)) {
      if (chunk.fromB > last.to) break;
      if (chunk.toB > first.from) return null;
      offset = chunk.toA - chunk.toB;
    }
    return [base.lineAt(first.from + offset).number, base.lineAt(last.from + offset).number].join(",");
  }

  markChanges(source?: string): number[] {
    const { doc } = this.view.state;
    const chunks = source === undefined ? [] : Chunk.build(Text.of(source.split(/\r?\n/)), doc);
    const decorations = [];
    const lines = [];
    for (const chunk of chunks) {
      const first = doc.lineAt(Math.min(doc.length, chunk.fromB)).number;
      const last = doc.lineAt(Math.min(doc.length, Math.max(chunk.fromB, chunk.toB - 1))).number;
      lines.push(first);
      const kind = chunk.fromB === chunk.toB ? "removed" : chunk.fromA === chunk.toA ? "added" : "modified";
      for (let n = first; n <= last; n++) {
        decorations.push(Decoration.line({ class: "git-" + kind }).range(doc.line(n).from));
      }
    }
    this.view.dispatch({ effects: this.#changes.set.of(Decoration.set(decorations)) });
    return lines;
  }

  readonly #marks = new Compartment();
  #minimap: Minimap | null = null;

  /** `sheet` is the element that scrolls. With `left`, goes on where the post was left. */
  constructor(sheet: HTMLElement, parent: HTMLElement, source: string, left: Left | undefined, { onEdit, onLine, onFiles, suggestions }: Hooks) {
    this.#sheet = sheet;
    const extensions = [
      baseExtensions, onSheet, hiddenInfo, this.#annotation.field, this.#changes.field, this.#marks.of([]), history(), drawSelection(), dropCursor(), highlightActiveLine(), highlightActiveLineGutter(),
      highlightSelectionMatches(), search({ top: true }), lintGutter(), indentUnit.of("  "), assist(suggestions),
      Prec.highest(keymap.of([{ key: "Enter", run: endQuote }])),
      keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap, { key: "Tab", run: indentItem, shift: indentLess }]),
      EditorView.domEventHandlers({
        paste: (event) => {
          const files = [...(event.clipboardData?.files ?? [])];
          // Text copied from an office program also carries a picture of itself.
          if (!files.length || event.clipboardData?.getData("text/plain")) return false;
          onFiles(files);
          return true;
        },
        drop: (event, view) => {
          const files = [...(event.dataTransfer?.files ?? [])];
          if (!files.length) return false;
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if (pos !== null) view.dispatch({ selection: { anchor: pos } });
          onFiles(files);
          return true;
        }
      }),
      EditorView.contentAttributes.of({ "aria-label": "Markdown 원문", spellcheck: "false", tabindex: "0" }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !update.transactions.some((entry) => entry.annotation(fromDisk))) onEdit(update.state.doc.toString());
        if (update.docChanged) this.#minimap?.refresh();
        else if (update.geometryChanged) this.#minimap?.redraw();
        if (update.docChanged || update.selectionSet) {
          const head = update.state.selection.main.head;
          const line = update.state.doc.lineAt(head);
          onLine(line.number, head - line.from + 1);
        }
      })
    ];
    this.view = new EditorView({
      parent,
      state: left ? EditorState.fromJSON(left.state, { extensions }, KEPT) : EditorState.create({ doc: source, extensions })
    });
    // The file may have changed while the post was not open.
    this.replace(source);
  }

  position(): ReadingPosition {
    const { view } = this;
    const { scrollTop } = this.#sheet;
    const { top } = this.#sheet.getBoundingClientRect();
    if (view.documentTop >= top) return { scrollTop, top: null };
    const block = view.lineBlockAtHeight(top - view.documentTop);
    // A wrapped paragraph can start several visual lines above the sheet.
    const x = view.contentDOM.getBoundingClientRect().left + 10;
    const visible = view.posAtCoords({ x, y: top + 1 });
    const pos = visible !== null && visible > block.from && visible < block.to ? visible + 1 : block.from;
    const place = view.coordsAtPos(pos);
    return { scrollTop, top: place ? { pos, hidden: top - place.top } : null };
  }

  leave(): Left {
    return { state: this.view.state.toJSON(KEPT), ...this.position() };
  }

  /** Scrolls to where the post was left. */
  scrollBack({ scrollTop, top }: ReadingPosition): void {
    if (top) this.view.dispatch({ effects: EditorView.scrollIntoView(Math.min(top.pos, this.view.state.doc.length), { y: "start", yMargin: -top.hidden }) });
    else this.#sheet.scrollTop = scrollTop;
  }

  get composing(): boolean {
    return this.view.composing;
  }

  get text(): string {
    return this.view.state.doc.toString();
  }

  get line(): number {
    return this.view.state.doc.lineAt(this.view.state.selection.main.head).number;
  }

  get column(): number {
    const head = this.view.state.selection.main.head;
    return head - this.view.state.doc.lineAt(head).from + 1;
  }

  /** The first line on screen, with how far it is scrolled past as a fraction. 1 while the form above still shows. */
  get topLine(): number {
    return this.#lineAt(0);
  }

  /** The line at a distance below the top of the sheet. */
  #lineAt(distance: number): number {
    const { view } = this;
    const offset = this.#sheet.getBoundingClientRect().top + distance - view.documentTop;
    if (offset <= 0) return 1;
    const block = view.lineBlockAtHeight(offset);
    return view.state.doc.lineAt(block.from).number + Math.min(1, (offset - block.top) / Math.max(1, block.height));
  }

  /** Draws the text on `canvas` until the returned function is called. */
  showMinimap(canvas: HTMLCanvasElement): () => void {
    const { view } = this;
    const minimap = new Minimap({
      canvas, view, sheet: this.#sheet,
      range: () => ({ top: this.#lineAt(0), bottom: this.#lineAt(this.#sheet.clientHeight) }),
      goTo: (line) => view.dispatch({ effects: EditorView.scrollIntoView(view.state.doc.line(Math.min(line, view.state.doc.lines)).from, { y: "center" }) })
    });
    this.#minimap = minimap;
    return () => {
      minimap.destroy();
      if (this.#minimap === minimap) this.#minimap = null;
    };
  }

  /** Runs an editing command. Throws an explanation when it does not fit the selection. */
  run(id: CommandId): void {
    const { view } = this;
    if (id === "up" || id === "down") {
      this.#sheet.scrollBy({ top: view.defaultLineHeight * (id === "up" ? -1 : 1) });
      return;
    }
    const edit = EDITS[id];
    if (!edit) return;
    if (view.composing) {
      // A Hangul syllable is still being typed. Leaving the field completes it.
      view.contentDOM.blur();
      view.focus();
      setTimeout(() => this.run(id), 50);
      return;
    }
    const plan = edit(this.text, view.state.selection.ranges.map(({ anchor, head }) => ({ anchor, head })));
    view.dispatch({
      changes: plan.edits,
      selection: EditorSelection.create(plan.selections.map(({ anchor, head }) => EditorSelection.range(anchor, head)), view.state.selection.mainIndex),
      scrollIntoView: true,
      userEvent: "input"
    });
  }

  /** Writes an image at the cursor in the syntax that fits the place. */
  insertImage(name: string, alt: string): void {
    const { state } = this.view;
    const { from, to } = state.selection.main;
    const before = state.sliceDoc(state.doc.lineAt(from).from, from);
    const after = state.sliceDoc(to, state.doc.lineAt(to).to);
    const text = contextAt(state, from) === "image-grid"
      ? `![[${name}|${alt.replace(/[|\]]/g, " ")}]]`
      : placeImage(`![${alt.replace(/[[\]\\]/g, "\\$&")}](${name})`, before, after);
    this.view.dispatch(state.replaceSelection(text), { scrollIntoView: true, userEvent: "input" });
    this.view.focus();
  }

  /** Replaces only the part that differs, so the cursor and scroll position stay. */
  replace(source: string, { edit = false } = {}): void {
    const current = this.text;
    if (current === source) return;
    let from = 0;
    const shortest = Math.min(current.length, source.length);
    while (from < shortest && current[from] === source[from]) from += 1;
    let tail = 0;
    while (tail < shortest - from && current[current.length - 1 - tail] === source[source.length - 1 - tail]) tail += 1;
    this.view.dispatch({
      changes: { from, to: current.length - tail, insert: source.slice(from, source.length - tail) },
      ...(edit
        ? { userEvent: "input", annotations: byStudio.of(true) }
        : { annotations: [byStudio.of(true), fromDisk.of(true), Transaction.addToHistory.of(false)] })
    });
  }

  /** Gives the editor the focus with the cursor where it was. The browser alone would put it at the start. */
  focus(): void {
    const { anchor, head } = this.view.state.selection.main;
    this.view.contentDOM.focus({ preventScroll: true });
    const [from, to] = [this.view.domAtPos(anchor), this.view.domAtPos(head)];
    getSelection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
  }

  /** Shows the front matter only in the form above the text, or as text too. */
  hideInfo(wanted: boolean): void {
    hideInfo(this.view, wanted);
  }

  /** Hides Markdown marks outside the lines being edited. */
  hideMarks(wanted: boolean): void {
    this.view.dispatch({ effects: this.#marks.reconfigure(wanted ? liveMarks : []) });
  }

  /** Returns false for a line of the hidden front matter, which has no place on screen. */
  goToLine(number: number): boolean {
    const { doc } = this.view.state;
    const line = doc.line(Math.min(Math.max(1, number), doc.lines));
    if (line.from < textStart(this.view.state)) return false;
    // Focus first: after a dialog, the browser puts the cursor at the start of the text.
    this.view.focus();
    this.view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 60 }) });
    return true;
  }

  showIssues(issues: Issue[]): void {
    const { doc } = this.view.state;
    this.view.dispatch(setDiagnostics(this.view.state, issues.filter((issue) => issue.line <= doc.lines).map((issue) => {
      const line = doc.line(issue.line);
      return { from: line.from, to: line.to, severity: issue.severity === "block" ? "error" as const : "warning" as const, message: issue.message };
    })));
  }

  destroy(): void {
    this.view.destroy();
  }
}
