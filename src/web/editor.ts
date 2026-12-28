import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { yamlFrontmatter } from "@codemirror/lang-yaml";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, EditorState, type Extension, Transaction } from "@codemirror/state";
import { Decoration, drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, MatchDecorator, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { Issue } from "../shared/types.ts";

/** Marks a change that came from the disk, not from typing. */
const fromDisk = Annotation.define<boolean>();

const highlight = HighlightStyle.define([
  { tag: [t.heading1, t.heading2], fontSize: "1.28em", fontWeight: "700", color: "var(--heading)" },
  { tag: t.heading3, fontSize: "1.14em", fontWeight: "700", color: "var(--heading)" },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: "700", color: "var(--heading)" },
  { tag: t.strong, fontWeight: "700", color: "var(--heading)" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.monospace, fontFamily: "var(--font-mono)", fontSize: "0.9em" },
  { tag: [t.link, t.url], color: "var(--link)" },
  { tag: t.quote, color: "var(--muted)" },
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
  "&": { height: "100%", fontSize: "var(--editor-size)", backgroundColor: "transparent", color: "var(--ink)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-ui)", lineHeight: "1.75", overflow: "auto" },
  ".cm-content": { padding: "20px 0 40vh", caretColor: "var(--accent)" },
  ".cm-line": { padding: "0 28px 0 10px" },
  ".cm-cursor": { borderLeftColor: "var(--accent)", borderLeftWidth: "2px" },
  ".cm-gutters": { backgroundColor: "transparent", border: "none", color: "var(--faint)", fontFamily: "var(--font-mono)", fontSize: "0.78em" },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "34px", padding: "0 6px 0 4px" },
  ".cm-gutter-lint": { width: "18px" },
  ".cm-activeLine": { backgroundColor: "var(--active-line)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--ink)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "var(--selection)" },
  ".cm-selectionMatch": { backgroundColor: "var(--selection-match)" },
  ".cm-blog-syntax": { color: "var(--accent-strong)", backgroundColor: "var(--accent-soft)", borderRadius: "3px" },
  ".cm-panels": { backgroundColor: "var(--surface)", color: "var(--ink)", borderColor: "var(--border)" },
  ".cm-panel.cm-search": { padding: "8px 28px 8px 12px", fontFamily: "var(--font-ui)", fontSize: "13px" },
  ".cm-panel.cm-search [name=close]": { fontSize: "18px", padding: "0 8px", color: "var(--muted)" },
  ".cm-textfield": { backgroundColor: "var(--bg)", border: "1px solid var(--control-border)", borderRadius: "5px", padding: "3px 7px", fontSize: "13px" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "var(--surface-2)", border: "1px solid var(--control-border)", borderRadius: "5px", color: "var(--ink)", fontSize: "13px" },
  ".cm-searchMatch": { backgroundColor: "var(--search)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--search-active)" },
  ".cm-tooltip": { backgroundColor: "var(--surface)", border: "1px solid var(--border)", borderRadius: "6px", color: "var(--ink)", fontSize: "13px" }
});

const phrases = EditorState.phrases.of({
  Find: "찾기", Replace: "바꾸기", next: "다음", previous: "이전", all: "모두 선택", "match case": "대소문자", regexp: "정규식", "by word": "단어 단위",
  replace: "바꾸기", "replace all": "모두 바꾸기", close: "닫기", "current match": "현재 결과", "on line": "줄", "replaced $ matches": "$개를 바꿨습니다"
});

/** Settings shared by the editor and the read-only comparison view. */
export const baseExtensions: Extension = [
  yamlFrontmatter({ content: markdown({ base: markdownLanguage }) }),
  syntaxHighlighting(highlight), blogSyntaxPlugin, theme, EditorView.lineWrapping, lineNumbers(), phrases
];

export class MarkdownEditor {
  readonly view: EditorView;

  constructor(parent: HTMLElement, source: string, onEdit: (text: string) => void) {
    this.view = new EditorView({
      parent,
      state: EditorState.create({
        doc: source,
        extensions: [
          baseExtensions, history(), drawSelection(), dropCursor(), highlightActiveLine(), highlightActiveLineGutter(),
          highlightSelectionMatches(), search({ top: true }), lintGutter(),
          keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap]),
          EditorView.contentAttributes.of({ "aria-label": "Markdown 원문", spellcheck: "false" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((entry) => entry.annotation(fromDisk))) onEdit(update.state.doc.toString());
          })
        ]
      })
    });
  }

  get composing(): boolean {
    return this.view.composing;
  }

  /** Replaces only the part that differs, so the cursor and scroll position stay. */
  replace(source: string, { edit = false } = {}): void {
    const current = this.view.state.doc.toString();
    if (current === source) return;
    let from = 0;
    const shortest = Math.min(current.length, source.length);
    while (from < shortest && current[from] === source[from]) from += 1;
    let tail = 0;
    while (tail < shortest - from && current[current.length - 1 - tail] === source[source.length - 1 - tail]) tail += 1;
    this.view.dispatch({
      changes: { from, to: current.length - tail, insert: source.slice(from, source.length - tail) },
      ...(edit ? { userEvent: "input" } : { annotations: [fromDisk.of(true), Transaction.addToHistory.of(false)] })
    });
  }

  goToLine(number: number): void {
    const { doc } = this.view.state;
    const line = doc.line(Math.min(Math.max(1, number), doc.lines));
    this.view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 60 }) });
    this.view.focus();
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
