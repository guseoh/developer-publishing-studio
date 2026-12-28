import { Annotation, EditorSelection, EditorState, type Extension, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView } from "@codemirror/view";

/** Marks a change that Studio makes itself. It may reach the hidden front matter. */
export const byStudio = Annotation.define<boolean>();

const setHidden = StateEffect.define<boolean>();

/** Where the closing "---" ends, or 0 when there is nothing to hide or no text after it. */
export function infoEnd(doc: Text): number {
  if (!/^---[ \t]*$/.test(doc.line(1).text)) return 0;
  for (let number = 2; number < doc.lines; number += 1) {
    const line = doc.line(number);
    if (/^---[ \t]*$/.test(line.text)) return line.to;
  }
  return 0;
}

const hidden = StateField.define<{ wanted: boolean; end: number }>({
  create: () => ({ wanted: false, end: 0 }),
  update(value, transaction) {
    let { wanted } = value;
    for (const effect of transaction.effects) if (effect.is(setHidden)) wanted = effect.value;
    if (!transaction.docChanged && wanted === value.wanted) return value;
    return { wanted, end: wanted ? infoEnd(transaction.newDoc) : 0 };
  },
  provide: (field) => EditorView.decorations.from(field, ({ end }) => (end ? Decoration.set(Decoration.replace({ block: true }).range(0, end)) : Decoration.none))
});

/**
 * Leaves the front matter out of the text while the form above shows it. What is
 * out of sight cannot be selected, typed over or deleted, not even with Ctrl+A.
 */
export const hiddenInfo: Extension = [
  hidden,
  EditorState.changeFilter.of((transaction) => {
    const { end } = transaction.startState.field(hidden);
    return !end || transaction.annotation(byStudio) ? true : [0, end + 1];
  }),
  EditorState.transactionFilter.of((transaction) => {
    const { end } = transaction.startState.field(hidden);
    if (!end || !transaction.selection || transaction.docChanged) return transaction;
    const start = end + 1;
    const { ranges, mainIndex } = transaction.selection;
    if (ranges.every((range) => range.from >= start)) return transaction;
    const inside = ranges.map((range) => EditorSelection.range(Math.max(start, range.anchor), Math.max(start, range.head)));
    return [transaction, { selection: EditorSelection.create(inside, mainIndex) }];
  })
];

export function hideInfo(view: EditorView, wanted: boolean): void {
  if (view.state.field(hidden).wanted === wanted) return;
  const start = wanted ? infoEnd(view.state.doc) + 1 : 0;
  const { main } = view.state.selection;
  view.dispatch({ effects: setHidden.of(wanted), ...(start > 1 && main.from < start ? { selection: { anchor: start } } : {}) });
}

/** The first position the cursor can reach. */
export function textStart(state: EditorState): number {
  const { end } = state.field(hidden);
  return end ? end + 1 : 0;
}
