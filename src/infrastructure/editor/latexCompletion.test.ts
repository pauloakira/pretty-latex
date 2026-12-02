import { completionStatus, currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { indentWithTab } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap, runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { EMPTY_INDEX, type ProjectIndex } from "../../application/completionIndex";
import { latexLanguage } from "./latexLanguage";
import { latexCompletion, openEnvironment } from "./latexCompletion";

let view: EditorView | null = null;

afterEach(() => {
  view?.destroy();
  view = null;
});

/** An editor holding `doc`, the cursor at `|`. */
function editor(doc: string, index: Partial<ProjectIndex> = {}): EditorView {
  const cursor = doc.indexOf("|");
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: doc.replace("|", ""),
      selection: EditorSelection.cursor(cursor),
      extensions: [latexLanguage, latexCompletion(() => ({ ...EMPTY_INDEX, ...index })), keymap.of([indentWithTab])],
    }),
  });
  return view;
}

/** Types `text` at the cursor the way a keystroke does, so the popup reacts to it. */
function type(v: EditorView, text: string) {
  v.dispatch(v.state.replaceSelection(text), { userEvent: "input.type" });
}

async function settle() {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 60));
}

async function open(v: EditorView): Promise<string[]> {
  startCompletion(v);
  await settle();
  return currentCompletions(v.state).map((c) => c.label);
}

function press(v: EditorView, key: string) {
  return runScopeHandlers(v, new KeyboardEvent("keydown", { key }), "editor");
}

const text = (v: EditorView) => v.state.doc.toString();
const cursor = (v: EditorView) => v.state.selection.main.head;

describe("latex completion", () => {
  it("opens on a backslash and filters as you type", async () => {
    const v = editor("|");
    type(v, "\\");
    await settle();
    expect(completionStatus(v.state)).toBe("active");
    type(v, "begi");
    await settle();
    const labels = currentCompletions(v.state).map((c) => c.label);
    expect(labels[0]).toBe("\\begin");
    expect(currentCompletions(v.state)[0].detail).toBe("Begin a new environment");
  });

  it("inserts commands with arguments as snippets, Tab moving between stops", async () => {
    const v = editor("$\\fra|$");
    expect(await open(v)).toContain("\\frac");
    expect(press(v, "Enter")).toBe(true);
    expect(text(v)).toBe("$\\frac{num}{den}$");
    // The first stop is selected: typing replaces it.
    type(v, "a");
    expect(press(v, "Tab")).toBe(true);
    type(v, "b");
    expect(text(v)).toBe("$\\frac{a}{b}$");
  });

  it("accepts with Tab, closes with Escape, and Tab indents when nothing is open", async () => {
    const v = editor("\\textb|");
    await open(v);
    expect(press(v, "Escape")).toBe(true);
    expect(completionStatus(v.state)).toBeNull();
    await open(v);
    press(v, "Tab");
    expect(text(v)).toBe("\\textbf{text}");

    const plain = editor("|word");
    press(plain, "Tab");
    expect(text(plain)).toMatch(/^\s+word$/);
  });

  it("offers nothing inside a comment", async () => {
    const v = editor("% \\sec|");
    expect(await open(v)).toEqual([]);
  });

  it("\\begin inserts a matching \\end with the cursor inside", async () => {
    const v = editor("\\begin|");
    await open(v);
    press(v, "Enter");
    expect(text(v)).toBe("\\begin{env}\n  \n\\end{env}");
    type(v, "proof");
    expect(text(v)).toBe("\\begin{proof}\n  \n\\end{proof}");
  });

  it("picking figure after \\begin{ inserts the full template", async () => {
    const v = editor("\\begin{fig|");
    expect(await open(v)).toContain("figure");
    press(v, "Enter");
    expect(text(v)).toContain("\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{file}");
    expect(text(v)).toMatch(/\\end\{figure\}$/);
  });

  it("picking an environment inside \\begin's own snippet replaces it with the template", async () => {
    const v = editor("\\begin|");
    await open(v);
    press(v, "Enter");
    type(v, "ite");
    expect(await open(v)).toContain("itemize");
    press(v, "Enter");
    expect(text(v)).toBe("\\begin{itemize}\n  \\item \n\\end{itemize}");
  });

  it("puts the open environment first after \\end{", async () => {
    const v = editor("\\begin{align}\nx\n\\end{|");
    const labels = await open(v);
    expect(labels[0]).toBe("align");
    press(v, "Enter");
    expect(text(v)).toBe("\\begin{align}\nx\n\\end{align}");
    expect(cursor(v)).toBe(text(v).length);
  });

  it("completes labels, citations (several keys) and files from the index", async () => {
    const index: Partial<ProjectIndex> = {
      labels: [{ name: "fig:plot", file: "main.tex" }],
      citations: [{ key: "knuth84", type: "book", author: "Knuth", year: "1984", title: "The TeXbook" }],
      files: ["chapters/intro.tex", "img/plot.png"],
    };
    const ref = editor("see \\cref{fig|}", index);
    expect(await open(ref)).toEqual(["fig:plot"]);
    press(ref, "Enter");
    expect(text(ref)).toBe("see \\cref{fig:plot}");

    const cite = editor("\\citep{lamport94, kn|", index);
    expect(await open(cite)).toEqual(["knuth84"]);
    expect(currentCompletions(cite.state)[0].detail).toBe("Knuth 1984 · The TeXbook");
    press(cite, "Enter");
    expect(text(cite)).toBe("\\citep{lamport94, knuth84");

    expect(await open(editor("\\input{|", index))).toEqual(["chapters/intro"]);
    expect(await open(editor("\\includegraphics[width=3cm]{|", index))).toEqual(["img/plot.png"]);
  });

  it("offers the project's own commands", async () => {
    const v = editor("\\no|", { commands: [{ name: "norm", args: 1, optional: false }] });
    const options = await open(v);
    expect(options[0]).toBe("\\norm");
    press(v, "Enter");
    expect(text(v)).toBe("\\norm{}");
    expect(cursor(v)).toBe(6);
  });
});

describe("openEnvironment", () => {
  it("finds the innermost unclosed environment", () => {
    expect(openEnvironment("\\begin{a}\\begin{b}\\end{b}")).toBe("a");
    expect(openEnvironment("\\begin{a}\\end{a}")).toBeNull();
    expect(openEnvironment("\\begin{a}% \\begin{b}")).toBe("a");
  });
});
