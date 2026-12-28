import {
  acceptCompletion, autocompletion, type Completion, type CompletionContext, completionKeymap, type CompletionResult,
  hasNextSnippetField, hasPrevSnippetField, nextSnippetField, prevSnippetField, clearSnippet, snippet, snippetKeymap, startCompletion
} from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import type { Snippet } from "../shared/types.ts";
import { toTemplate } from "./snippets.ts";

export type LinkTarget = { title: string; path: string; insert: string };
export type SlashCommand = { name: string; label: string; run: () => void };
export type Suggestions = {
  snippets: Snippet[];
  links: LinkTarget[];
  /** `name` is how the image is written in the open post. Images in the same folder come first. */
  images: { name: string; near: boolean }[];
  commands: SlashCommand[];
};

/** Where the cursor is, as far as it decides what may be suggested. */
export function contextAt(state: EditorState, pos: number): "text" | "image-grid" | "code" | "info" {
  for (let node = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent!) {
    if (node.name === "Frontmatter") return "info";
    if (node.name === "InlineCode" || node.name === "CodeBlock") return "code";
    if (node.name === "FencedCode") return /^\s*[`~]{3,}\s*image-grid\b/.test(state.doc.lineAt(node.from).text) ? "image-grid" : "code";
    if (!node.parent) break;
  }
  return "text";
}

type ChoiceRange = { from: number; to: number; options: string[] };
const setChoices = StateEffect.define<ChoiceRange[]>();
const choiceRanges = StateField.define<ChoiceRange[]>({
  create: () => [],
  update(ranges, transaction) {
    for (const effect of transaction.effects) if (effect.is(setChoices)) return effect.value;
    if (!ranges.length) return ranges;
    if (!hasNextSnippetField(transaction.startState) && !hasPrevSnippetField(transaction.startState)) return [];
    return transaction.docChanged
      ? ranges.map((range) => ({ ...range, from: transaction.changes.mapPos(range.from, -1), to: transaction.changes.mapPos(range.to, 1) }))
      : ranges;
  }
});

const choiceAt = (state: EditorState) => {
  const { from, to } = state.selection.main;
  return state.field(choiceRanges).find((range) => from >= range.from && to <= range.to);
};

function openChoices(view: EditorView): boolean {
  if (choiceAt(view.state)) startCompletion(view);
  return true;
}

function applySnippet(entry: Snippet, slash: boolean) {
  return (view: EditorView, completion: Completion, from: number, to: number) => {
    const template = toTemplate(entry.body);
    if (!template) return;
    const start = slash ? from - 1 : from;
    const first = view.state.doc.lineAt(start);
    const indent = first.text.match(/^\s*/)![0].length;
    snippet(template.text)(view, completion, start, to);
    const { doc } = view.state;
    const choices = template.choices.flatMap(({ line, column, options }): ChoiceRange[] => {
      const at = line === 0 ? start + column : doc.line(first.number + line).from + indent + column;
      const end = at + options[0]!.length;
      return doc.sliceString(at, end) === options[0] ? [{ from: at, to: end, options }] : [];
    });
    view.dispatch({ effects: setChoices.of(choices) });
    openChoices(view);
  };
}

/** Inserts a link or image and reuses closing characters that are already there. */
function applyClosed(text: string, closing: string) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const end = view.state.sliceDoc(to, to + closing.length) === closing ? to + closing.length : to;
    view.dispatch({ changes: { from, to: end, insert: text + closing }, selection: { anchor: from + text.length + closing.length }, userEvent: "input.complete" });
  };
}

export function assist(suggestions: () => Suggestions): Extension {
  const choices = (context: CompletionContext): CompletionResult | null => {
    const range = choiceAt(context.state);
    return range ? { from: range.from, to: range.to, filter: false, options: range.options.map((label) => ({ label })) } : null;
  };

  const blocks = (context: CompletionContext): CompletionResult | null => {
    const slash = context.matchBefore(/(?:^|\s)\/[^\s/]*$/);
    const prefix = slash ? null : context.matchBefore(/^\s*[a-z][a-z-]+$/);
    const match = slash ?? prefix;
    if (!match || contextAt(context.state, context.pos) !== "text") return null;
    const from = match.from + match.text.search(slash ? /\/[^/]*$/ : /\S/) + (slash ? 1 : 0);
    const { snippets, commands } = suggestions();
    const options: Completion[] = snippets.filter((entry) => toTemplate(entry.body)).map((entry) => ({
      label: slash ? `${entry.prefix} ${entry.description || entry.name}` : entry.prefix,
      displayLabel: entry.prefix,
      detail: entry.description || entry.name,
      apply: applySnippet(entry, slash !== null)
    }));
    if (slash) {
      options.push(...commands.map(({ name, label, run }): Completion => ({
        label: `${name} ${label}`, displayLabel: name, detail: label, boost: -1,
        apply: (view, _completion, start, end) => {
          view.dispatch({ changes: { from: start - 1, to: end }, userEvent: "input.complete" });
          run();
        }
      })));
    }
    return { from, options, validFor: slash ? /^[^\s/]*$/ : /^[a-z-]*$/ };
  };

  const targets = (context: CompletionContext): CompletionResult | null => {
    const wiki = context.matchBefore(/!?\[\[[^\]\n|#]*$/);
    const path = wiki ? null : context.matchBefore(/!\[[^\]\n]*\]\([^)\n]*$/);
    const match = wiki ?? path;
    if (!match) return null;
    const place = contextAt(context.state, context.pos);
    if (place !== "text" && place !== "image-grid") return null;
    const { links, images } = suggestions();
    const from = match.from + match.text.lastIndexOf(wiki ? "[[" : "](") + 2;
    if (path) {
      const near = images.filter((image) => image.near);
      return { from, validFor: /^[^)\n]*$/, options: near.map(({ name }) => ({ label: name, apply: applyClosed(/\s/.test(name) ? `<${name}>` : name, ")") })) };
    }
    const options = match.text.startsWith("!")
      ? images.map(({ name, near }): Completion => ({ label: name, boost: near ? 1 : 0, apply: applyClosed(name, "]]") }))
      : links.map(({ title, path: file, insert }): Completion => ({ label: title, detail: file, apply: applyClosed(insert, "]]") }));
    return { from, options, validFor: /^[^\]\n|#]*$/ };
  };

  return [
    choiceRanges,
    autocompletion({ override: [choices, targets, blocks], icons: false, defaultKeymap: false, maxRenderedOptions: 60 }),
    Prec.highest(keymap.of([...completionKeymap, { key: "Tab", run: acceptCompletion }])),
    snippetKeymap.of([
      { key: "Tab", run: (view) => nextSnippetField(view) && openChoices(view), shift: (view) => prevSnippetField(view) && openChoices(view) },
      { key: "Escape", run: clearSnippet }
    ])
  ];
}
