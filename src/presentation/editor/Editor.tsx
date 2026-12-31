import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { bracketMatching } from "@codemirror/language";
import { lintGutter, setDiagnostics, type Diagnostic as LintDiagnostic } from "@codemirror/lint";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { EditorState, Prec, StateEffect, StateField, Transaction, type TransactionSpec } from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  scrollPastEnd,
} from "@codemirror/view";
import { useEffect, useMemo, useRef } from "react";
import type { Diagnostic } from "../../domain/build";
import { EMPTY_INDEX } from "../../application/completionIndex";
import { editorTheme } from "../../infrastructure/editor/editorTheme";
import { latexBrackets } from "../../infrastructure/editor/latexBrackets";
import { latexCompletion, type IndexProvider } from "../../infrastructure/editor/latexCompletion";
import { latexLanguage } from "../../infrastructure/editor/latexLanguage";

export type CursorStyle = "bar" | "block";

type Props = {
  /** Which document is shown. Each key keeps its own text, selection and undo history. */
  docKey: string;
  /** Text for a key the editor hasn't seen yet. Ignored afterwards (it's uncontrolled). */
  text: string;
  /** Keys still open; states for any others are dropped. */
  openKeys?: readonly string[];
  /**
   * Each open document's text and how many times it was replaced from disk. When the
   * count moves, the editor takes the new text (the tab shown or one in the background).
   */
  reloads?: readonly { key: string; text: string; version: number }[];
  cursorStyle?: CursorStyle;
  /** Build errors and warnings for the shown document, marked in the gutter and text. */
  diagnostics?: readonly Diagnostic[];
  /** A line to move to and flash (inverse search from the PDF); the nonce repeats it. */
  reveal?: { line: number; nonce: number } | null;
  /** ⌘↵: jump from this line to the PDF (forward search). */
  onSyncToPdf?: (line: number) => void;
  /** The cursor's line, for the status line. */
  onCursorLine?: (line: number) => void;
  onChange?: (docKey: string, text: string) => void;
  /** Labels, citations, macros and files the completion popup offers, for the shown document. */
  completionIndex?: IndexProvider;
};

/**
 * The LaTeX source editor (CodeMirror 6): highlighting, line numbers, active line, undo
 * (⌘Z / ⇧⌘Z), find and replace (⌘F), soft wrap, Tab to indent, auto-closing brackets and
 * completion after a backslash. One view is reused for every tab; switching swaps in that tab's saved EditorState.
 */
export function Editor({
  docKey,
  text,
  openKeys,
  reloads,
  cursorStyle = "block",
  diagnostics = NONE,
  reveal,
  onSyncToPdf,
  onCursorLine,
  onChange,
  completionIndex,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const shownKey = useRef(docKey);
  const states = useRef(new Map<string, EditorState>());
  // Keep the latest callback without rebuilding the editor on every render.
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSyncRef = useRef(onSyncToPdf);
  onSyncRef.current = onSyncToPdf;
  const onCursorRef = useRef(onCursorLine);
  onCursorRef.current = onCursorLine;
  const indexRef = useRef(completionIndex);
  indexRef.current = completionIndex;
  const reportCursor = (state: EditorState) =>
    onCursorRef.current?.(state.doc.lineAt(state.selection.main.head).number);

  const extensions = useMemo(
    () => [
      lineNumbers(),
      lintGutter(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      drawSelection(),
      history(),
      bracketMatching(),
      search({ top: true }),
      highlightSelectionMatches(),
      EditorView.lineWrapping,
      // Writing at the end of a long file: the last line can scroll up to the middle, and
      // the cursor keeps a third of the window below it instead of hugging the status bar.
      scrollPastEnd(),
      EditorView.scrollMargins.of((view) => ({ bottom: cursorBottomMargin(view.scrollDOM.clientHeight) })),
      latexLanguage,
      editorTheme,
      latexCompletion((text) => indexRef.current?.(text) ?? EMPTY_INDEX),
      latexBrackets(),
      EditorView.editorAttributes.of({ class: cursorStyle === "block" ? "cm-block-cursor" : "" }),
      // Ahead of the default keymap, where ⌘↵ inserts a blank line.
      Prec.highest(
        keymap.of([
          {
            key: "Mod-Enter",
            run: (view) => {
              if (!onSyncRef.current) return false;
              onSyncRef.current(view.state.doc.lineAt(view.state.selection.main.head).number);
              return true;
            },
          },
        ]),
      ),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      syncedLine,
      EditorView.updateListener.of((update) => {
        if (update.docChanged) onChangeRef.current?.(shownKey.current, update.state.doc.toString());
        if (update.selectionSet || update.docChanged) reportCursor(update.state);
      }),
    ],
    // cursorStyle is read once, when the editor is created.
    [],
  );

  useEffect(() => {
    if (!host.current) return;
    const created = new EditorView({ parent: host.current, state: EditorState.create({ doc: text, extensions }) });
    view.current = created;
    reportCursor(created.state);
    created.focus();
    return () => {
      created.destroy();
      view.current = null;
    };
    // The first document is read once; later ones arrive through docKey.
  }, [extensions]);

  useEffect(() => {
    const current = view.current;
    if (!current || shownKey.current === docKey) return;
    states.current.set(shownKey.current, current.state);
    shownKey.current = docKey;
    const next = states.current.get(docKey) ?? EditorState.create({ doc: text, extensions });
    current.setState(next);
    reportCursor(next);
    current.dispatch({ effects: EditorView.scrollIntoView(next.selection.main.head, { y: "center" }) });
    current.focus();
    // text only matters for a key seen for the first time, read right here.
  }, [docKey, extensions]);

  // A line from the PDF (⌘-click): cursor to its start, centred, and a passing highlight.
  // After the docKey effect, so it lands in the document just switched to.
  const revealed = useRef(0);
  useEffect(() => {
    const current = view.current;
    // Each jump once: coming back to this tab later mustn't replay it.
    if (!current || !reveal || reveal.nonce === revealed.current) return;
    revealed.current = reveal.nonce;
    const line = current.state.doc.line(Math.min(Math.max(reveal.line, 1), current.state.doc.lines));
    current.dispatch({
      selection: { anchor: line.from },
      effects: [EditorView.scrollIntoView(line.from, { y: "center" }), flashLine.of(line.from)],
    });
    current.focus();
    const timer = setTimeout(() => current.dispatch({ effects: flashLine.of(null) }), FLASH_MS);
    return () => clearTimeout(timer);
    // The nonce makes the same line jump again.
  }, [reveal?.nonce, docKey]);

  // After the docKey effect, so a switched-in state gets the current marks.
  useEffect(() => {
    const current = view.current;
    if (!current) return;
    current.dispatch(setDiagnostics(current.state, toLint(current.state.doc, diagnostics)));
  }, [docKey, diagnostics]);

  // Text replaced from disk (another program changed the file): change only what differs,
  // so the cursor and the scroll stay where they were as far as the new text allows. It's
  // one undo step, so ⌘Z brings back the text from before the reload.
  const versions = useRef(new Map<string, number>());
  useEffect(() => {
    if (!reloads) return;
    for (const { key, text: next, version } of reloads) {
      if ((versions.current.get(key) ?? 0) === version) continue;
      versions.current.set(key, version);
      const current = view.current;
      const shown = current && key === shownKey.current;
      const state = shown ? current.state : states.current.get(key);
      // Never shown yet: its state will be made from the new text.
      if (!state) continue;
      const spec = reloadSpec(state.doc.toString(), next);
      if (!spec) continue;
      if (shown) current.dispatch(spec);
      else states.current.set(key, state.update(spec).state);
    }
  }, [reloads]);

  useEffect(() => {
    if (!openKeys) return;
    for (const key of states.current.keys()) if (!openKeys.includes(key)) states.current.delete(key);
    for (const key of versions.current.keys()) if (!openKeys.includes(key)) versions.current.delete(key);
  }, [openKeys]);

  return <div className="editor" ref={host} />;
}

const NONE: readonly Diagnostic[] = [];

/**
 * The change from `before` to `after` as one replacement of the part that differs (the
 * common start and end stay), marked as a reload and kept apart from typing in the undo
 * history. Null when the texts are the same.
 */
export function reloadSpec(before: string, after: string): TransactionSpec | null {
  if (before === after) return null;
  let start = 0;
  const shorter = Math.min(before.length, after.length);
  while (start < shorter && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let end = 0;
  while (
    end < shorter - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  )
    end++;
  return {
    changes: { from: start, to: before.length - end, insert: after.slice(start, after.length - end) },
    annotations: [Transaction.userEvent.of("reload"), isolateHistory.of("full")],
  };
}

/**
 * Room kept below the cursor when typing or moving scrolls the editor: a third of its
 * height, so the line being written sits around the middle (as in VS Code or Overleaf).
 */
export function cursorBottomMargin(editorHeight: number): number {
  return Math.max(0, Math.round(editorHeight / 3));
}

/** How long the line a ⌘-click jumped to stays highlighted. */
const FLASH_MS = 1800;

/** Sets (a line's start) or clears (null) the synced-line highlight. */
const flashLine = StateEffect.define<number | null>();
const syncedMark = Decoration.line({ class: "cm-synced-line" });

const syncedLine = StateField.define({
  create: () => Decoration.none,
  update(marks, transaction) {
    let next = marks.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(flashLine)) next = effect.value === null ? Decoration.none : Decoration.set([syncedMark.range(effect.value)]);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

/** Build diagnostics as CodeMirror ones: the whole line, or line 1 when the log gave none. */
function toLint(doc: EditorState["doc"], diagnostics: readonly Diagnostic[]): LintDiagnostic[] {
  return diagnostics.map((d) => {
    const line = doc.line(Math.min(Math.max(d.line, 1), doc.lines));
    return { from: line.from, to: line.to, severity: d.severity, message: d.message, source: "latexmk" };
  });
}
