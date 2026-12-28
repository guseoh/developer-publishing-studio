import { unifiedMergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { baseExtensions } from "./editor.ts";

/** Read-only view of how `before` turns into `after`. */
export function showComparison(parent: HTMLElement, before: string, after: string): EditorView {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc: after,
      extensions: [
        baseExtensions, EditorState.readOnly.of(true), EditorView.editable.of(false),
        EditorView.contentAttributes.of({ "aria-label": "바뀐 내용", tabindex: "0" }),
        // Removed parts are read on their own, where the end of a front matter looks like a heading.
        unifiedMergeView({ original: before, mergeControls: false, syntaxHighlightDeletions: false, gutter: true, collapseUnchanged: { margin: 2, minSize: 6 } }),
        EditorState.phrases.of({ "$ unchanged lines": "바뀌지 않은 $줄" })
      ]
    })
  });
}
