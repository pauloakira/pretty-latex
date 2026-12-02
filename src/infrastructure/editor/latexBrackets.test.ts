import { currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { defaultKeymap } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap, runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { EMPTY_INDEX, type ProjectIndex } from "../../application/completionIndex";
import { latexBrackets } from "./latexBrackets";
import { latexCompletion } from "./latexCompletion";
import { latexLanguage } from "./latexLanguage";

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

/** An editor holding `doc`; `|` is the cursor, `<…>` a selection. */
function editor(doc: string, index: Partial<ProjectIndex> = {}): EditorView {
  const sel = doc.includes("<")
    ? EditorSelection.range(doc.indexOf("<"), doc.indexOf(">") - 1)
    : EditorSelection.cursor(doc.indexOf("|"));
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: doc.replace(/[|<>]/g, ""),
      selection: sel,
      extensions: [
        latexLanguage,
        latexCompletion(() => ({ ...EMPTY_INDEX, ...index })),
        latexBrackets(),
        keymap.of(defaultKeymap),
      ],
    }),
  });
  return view;
}

/** Types characters one at a time through the editor's input handlers, like keystrokes. */
function type(v: EditorView, text: string) {
  for (const ch of text) {
    const { from, to } = v.state.selection.main;
    const insert = () => v.state.update(v.state.replaceSelection(ch), { userEvent: "input.type" });
    if (!v.state.facet(EditorView.inputHandler).some((handler) => handler(v, from, to, ch, insert))) v.dispatch(insert());
  }
}

const press = (v: EditorView, key: string) => runScopeHandlers(v, new KeyboardEvent("keydown", { key }), "editor");
/** The document with `|` at the cursor. */
const shown = (v: EditorView) => {
  const at = v.state.selection.main.head;
  const doc = v.state.doc.toString();
  return doc.slice(0, at) + "|" + doc.slice(at);
};
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 60));
};

describe("auto-closing brackets", () => {
  it("closes braces, brackets and parentheses", () => {
    for (const [open, pair] of [["{", "{|}"], ["[", "[|]"], ["(", "(|)"]]) {
      const v = editor("|");
      type(v, open);
      expect(shown(v)).toBe(pair);
    }
  });

  it("steps over a closer that's already there", () => {
    const v = editor("|");
    type(v, "\\textbf{x}");
    expect(shown(v)).toBe("\\textbf{x}|");
  });

  it("wraps a selection", () => {
    const v = editor("make <bold> text");
    type(v, "{");
    expect(v.state.doc.toString()).toBe("make {bold} text");
  });

  it("deletes an empty pair with Backspace", () => {
    const v = editor("|");
    type(v, "\\section{");
    expect(press(v, "Backspace")).toBe(true);
    expect(shown(v)).toBe("\\section|");
  });

  it("leaves quotes and dollars alone", () => {
    const v = editor("|");
    type(v, "``q'' and $x$ and $$y$$");
    expect(shown(v)).toBe("``q'' and $x$ and $$y$$|");
  });

  it("doesn't pair after an escaping backslash: \\{, \\[ and \\(", () => {
    const v = editor("|");
    type(v, "\\{ \\[ \\(");
    expect(shown(v)).toBe("\\{ \\[ \\(|");
    const lineBreak = editor("|");
    type(lineBreak, "\\\\[");
    expect(shown(lineBreak)).toBe("\\\\[|]");
  });

  it("opens the label and citation popups inside an auto-closed pair", async () => {
    const v = editor("see |", {
      labels: [{ name: "fig:plot", file: "main.tex" }],
      citations: [{ key: "knuth84", type: "book", author: "Knuth", year: "1984", title: "The TeXbook" }],
    });
    type(v, "\\ref{");
    expect(shown(v)).toBe("see \\ref{|}");
    startCompletion(v);
    await settle();
    expect(currentCompletions(v.state).map((c) => c.label)).toEqual(["fig:plot"]);
    press(v, "Enter");
    expect(shown(v)).toBe("see \\ref{fig:plot|}");
    type(v, "}");
    expect(shown(v)).toBe("see \\ref{fig:plot}|");

    type(v, " \\cite{");
    startCompletion(v);
    await settle();
    press(v, "Enter");
    expect(v.state.doc.toString()).toBe("see \\ref{fig:plot} \\cite{knuth84}");
  });

  it("accepting \\frac gives single braces", async () => {
    const v = editor("$|$");
    type(v, "\\fra");
    startCompletion(v);
    await settle();
    press(v, "Enter");
    expect(v.state.doc.toString()).toBe("$\\frac{num}{den}$");
  });

  it("\\begin{ with its auto-closed brace still inserts the whole environment", async () => {
    const v = editor("|");
    type(v, "\\begin{ite");
    expect(shown(v)).toBe("\\begin{ite|}");
    startCompletion(v);
    await settle();
    press(v, "Enter");
    expect(v.state.doc.toString()).toBe("\\begin{itemize}\n  \\item \n\\end{itemize}");
  });

  it("a fresh \\begin{ inside another environment still gets its own block", async () => {
    const v = editor("\\begin{document}\n|\n\\end{document}");
    type(v, "\\begin{enu");
    startCompletion(v);
    await settle();
    press(v, "Enter");
    expect(v.state.doc.toString()).toBe("\\begin{document}\n\\begin{enumerate}\n  \\item \n\\end{enumerate}\n\\end{document}");
  });

  it("renaming an existing environment only changes its name", async () => {
    const v = editor("\\begin{fig|}\nx\n\\end{figure}");
    startCompletion(v);
    await settle();
    press(v, "Enter");
    expect(v.state.doc.toString()).toBe("\\begin{figure}\nx\n\\end{figure}");
  });
});
