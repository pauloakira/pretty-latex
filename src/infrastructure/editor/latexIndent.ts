import { indentLess, indentMore, insertNewlineAndIndent } from "@codemirror/commands";
import { getIndentation, getIndentUnit, indentService, indentString, indentUnit, IndentContext } from "@codemirror/language";
import {
  EditorSelection,
  EditorState,
  Prec,
  StateField,
  countColumn,
  type ChangeSpec,
  type Extension,
  type StateCommand,
  type TransactionSpec,
} from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, keymap, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { detectIndentUnit, indentColumn, isBlankOrComment, leadingClosers, openVerbatim } from "../../domain/indent";

/** How far back to look for an open verbatim environment. */
const VERBATIM_LOOKBACK = 100_000;

/**
 * The indent unit of the document: detected from its text when its state is created (each
 * tab has its own state), so a tab-indented file keeps tabs. Snippets follow it too, since
 * CodeMirror turns their leading tabs into this unit.
 */
const detectedUnit = StateField.define<string>({
  create: (state) => detectIndentUnit(state.doc.toString()),
  update: (unit) => unit,
  provide: (field) => indentUnit.from(field),
});

/** The LaTeX indent rules (domain/indent) as CodeMirror's indent service. */
const latexIndentService = indentService.of((context, pos) => {
  const line = context.lineAt(pos, 1);
  // Inside verbatim, lstlisting or minted, and on comment lines, the indent is the author's.
  if (/^\s*%/.test(line.text)) return null;
  const before = context.state.doc.sliceString(Math.max(0, line.from - VERBATIM_LOOKBACK), line.from);
  const verbatim = openVerbatim(before);
  if (verbatim && !line.text.trimStart().startsWith(`\\end{${verbatim}}`)) return null;

  // The nearest line above with code in it.
  let reference: { text: string; from: number } | null = null;
  let at = line.from;
  while (at > 0) {
    const above = context.lineAt(at - 1, -1);
    if (!isBlankOrComment(above.text)) {
      reference = above;
      break;
    }
    at = above.from;
  }
  const unit = getIndentUnit(context.state);
  if (!reference) return indentColumn(null, 0, line.text, unit);
  return indentColumn(reference.text, context.lineIndent(reference.from, -1), line.text, unit);
});

/** A line made only of closers, being typed: `\end{…}`, `}`, `]` or `\]` at its start. */
const CLOSING_LINE = /^\s*(?:\\end\b|\}|\]|\\\])/;

/**
 * Typing a closer at the start of a line (or picking `\end{…}` from the completion list)
 * moves that line back to its opener's level, in the same transaction, so one ⌘Z undoes
 * both the keystroke and the re-indent.
 */
const reindentOnInput = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !(tr.isUserEvent("input.type") || tr.isUserEvent("input.complete"))) return tr;
  const state = tr.state;
  const changes: ChangeSpec[] = [];
  const seen = new Set<number>();
  for (const range of state.selection.ranges) {
    const line = state.doc.lineAt(range.head);
    if (seen.has(line.from)) continue;
    seen.add(line.from);
    const head = line.text.slice(0, range.head - line.from);
    if (!CLOSING_LINE.test(head) || leadingClosers(line.text.trimStart()) === 0) continue;
    const column = getIndentation(state, line.from);
    if (column === null) continue;
    const current = /^\s*/.exec(line.text)?.[0] ?? "";
    const wanted = indentString(state, column);
    if (current !== wanted) changes.push({ from: line.from, to: line.from + current.length, insert: wanted });
  }
  return changes.length ? [tr, { changes, sequential: true } as TransactionSpec] : tr;
});

/** `\begin{env}…` before the cursor and `\end{env}` after it, on one line. */
const BEGIN_BEFORE = /\\begin\s*\{([^{}]+)\}(?:\s*\[[^\]]*\]|\s*\{[^{}]*\})*\s*$/;

/**
 * Enter between `\begin{env}` and `\end{env}`: the cursor on its own indented line, the
 * \end below it at the outer level. Elsewhere, the usual newline with the LaTeX indent.
 */
export const latexEnter: StateCommand = ({ state, dispatch }) => {
  const range = state.selection.main;
  if (state.selection.ranges.length > 1 || !range.empty) return insertNewlineAndIndent({ state, dispatch });
  const line = state.doc.lineAt(range.head);
  const before = line.text.slice(0, range.head - line.from);
  const after = line.text.slice(range.head - line.from);
  const begin = BEGIN_BEFORE.exec(before);
  const end = /^\s*\\end\s*\{([^{}]+)\}/.exec(after);
  if (!begin || !end || begin[1].trim() !== end[1].trim()) return insertNewlineAndIndent({ state, dispatch });

  const outer = countColumn(/^\s*/.exec(line.text)?.[0] ?? "", state.tabSize);
  const context = new IndentContext(state, { simulateBreak: range.head, simulateDoubleBreak: true });
  const inner = getIndentation(context, range.head) ?? outer;
  const middle = indentString(state, inner);
  const insert = `\n${middle}\n${indentString(state, outer)}`;
  const to = range.head + (/^\s*/.exec(after)?.[0].length ?? 0);
  dispatch(
    state.update({
      changes: { from: range.head, to, insert },
      selection: EditorSelection.cursor(range.head + 1 + middle.length),
      scrollIntoView: true,
      userEvent: "input",
    }),
  );
  return true;
};

/** Tab: one indent at the cursor (to the next indent stop), or indent the selected lines. */
export const latexTab: StateCommand = ({ state, dispatch }) => {
  if (state.selection.ranges.some((r) => !r.empty)) return indentMore({ state, dispatch });
  const unit = state.facet(indentUnit);
  dispatch(
    state.update(
      state.changeByRange((range) => {
        const line = state.doc.lineAt(range.head);
        let insert = unit;
        if (unit !== "\t") {
          const column = countColumn(line.text, state.tabSize, range.head - line.from);
          insert = " ".repeat(unit.length - (column % unit.length));
        }
        return { changes: { from: range.head, insert }, range: EditorSelection.cursor(range.head + insert.length) };
      }),
      { scrollIntoView: true, userEvent: "input.indent" },
    ),
  );
  return true;
};

/** Backspace in a line's leading whitespace removes one whole indent, back to the last stop. */
export const latexBackspace: StateCommand = ({ state, dispatch }) => {
  if (state.selection.ranges.some((r) => !r.empty)) return false;
  const unit = getIndentUnit(state);
  const changes: ChangeSpec[] = [];
  for (const range of state.selection.ranges) {
    const line = state.doc.lineAt(range.head);
    const before = line.text.slice(0, range.head - line.from);
    if (before === "" || /\S/.test(before)) return false;
    const column = countColumn(before, state.tabSize);
    const target = Math.max(0, Math.ceil(column / unit) * unit - unit);
    // Drop whitespace from the end until the column is back at the stop.
    let keep = before.length;
    while (keep > 0 && countColumn(before.slice(0, keep), state.tabSize) > target) keep -= 1;
    const from = line.from + keep;
    changes.push({ from, to: range.head });
  }
  dispatch(state.update({ changes, scrollIntoView: true, userEvent: "delete.backward" }));
  return true;
};

/**
 * Hanging indent for soft-wrapped lines: a wrapped line continues at the indentation of the
 * line it belongs to, and an `\item` line's text continues under the text after `\item`.
 * Done with padding plus a negative text-indent on the line, so the first row stays where
 * it was and CodeMirror measures cursor, selection and underlines from the real layout.
 */
const hangingIndent = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.geometryChanged) this.decorations = build(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const hangCache = new Map<number, Decoration>();

/** Columns a wrapped row of `text` hangs at: its indentation, plus `\item ` on an item. */
export function hangColumns(text: string, tabSize: number): number {
  const lead = /^\s*/.exec(text)?.[0] ?? "";
  const item = /^\\item(?:\s*\[[^\]]*\])?\s+/.exec(text.slice(lead.length));
  return countColumn(lead, tabSize) + (item ? item[0].length : 0);
}

function build(view: EditorView): DecorationSet {
  const ranges = [];
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = view.state.doc.lineAt(pos);
      const columns = hangColumns(line.text, view.state.tabSize);
      if (columns > 0) {
        let mark = hangCache.get(columns);
        if (!mark) {
          mark = Decoration.line({ attributes: { style: `--hang: ${columns}ch`, class: "cm-hanging" } });
          hangCache.set(columns, mark);
        }
        ranges.push(mark.range(line.from));
      }
      pos = line.to + 1;
    }
  }
  return Decoration.set(ranges);
}

/**
 * LaTeX indentation: environment-aware Enter and re-indent (⌥⌘\), closers that snap back
 * to their opener's level, Tab / Shift-Tab / Backspace by whole indents, the file's own
 * indent unit, and hanging indent for wrapped lines.
 */
export function latexIndentation(): Extension {
  return [
    detectedUnit,
    latexIndentService,
    reindentOnInput,
    hangingIndent,
    // Ahead of the default keymap (Enter, Backspace); after completion and snippets, which
    // take Tab and Enter first while they are active.
    Prec.high(
      keymap.of([
        { key: "Enter", run: latexEnter },
        { key: "Tab", run: latexTab, shift: indentLess },
        { key: "Backspace", run: latexBackspace },
      ]),
    ),
  ];
}
