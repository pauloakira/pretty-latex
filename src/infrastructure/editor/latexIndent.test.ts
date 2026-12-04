import { currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentSelection, undo } from "@codemirror/commands";
import { getIndentUnit } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap, runScopeHandlers } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { EMPTY_INDEX } from "../../application/completionIndex";
import { latexBrackets } from "./latexBrackets";
import { latexCompletion } from "./latexCompletion";
import { hangColumns, latexIndentation } from "./latexIndent";
import { latexLanguage } from "./latexLanguage";

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

/** An editor as the app builds it, holding `doc`; `|` is the cursor, `<…>` a selection. */
function editor(doc: string): EditorView {
  const selection = doc.includes("<")
    ? EditorSelection.range(doc.indexOf("<"), doc.indexOf(">") - 1)
    : EditorSelection.cursor(Math.max(0, doc.indexOf("|")));
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: doc.replace(/[|<>]/g, ""),
      selection,
      extensions: [
        history(),
        latexLanguage,
        latexCompletion(() => EMPTY_INDEX),
        latexBrackets(),
        latexIndentation(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
      ],
    }),
  });
  return view;
}

/** Types through the input handlers and filters, like keystrokes do. */
function type(v: EditorView, text: string) {
  for (const ch of text) {
    const { from, to } = v.state.selection.main;
    const insert = () => v.state.update(v.state.replaceSelection(ch), { userEvent: "input.type" });
    if (!v.state.facet(EditorView.inputHandler).some((handler) => handler(v, from, to, ch, insert))) v.dispatch(insert());
  }
}

const press = (v: EditorView, key: string, mods: KeyboardEventInit = {}) =>
  runScopeHandlers(v, new KeyboardEvent("keydown", { key, ...mods }), "editor");
const shown = (v: EditorView) => {
  const at = v.state.selection.main.head;
  const doc = v.state.doc.toString();
  return doc.slice(0, at) + "|" + doc.slice(at);
};
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 60));
};

describe("Enter", () => {
  it("goes one level deeper after \\begin and keeps the level elsewhere", () => {
    const v = editor("\\begin{itemize}|");
    press(v, "Enter");
    expect(shown(v)).toBe("\\begin{itemize}\n  |");
    type(v, "\\item a");
    press(v, "Enter");
    expect(shown(v)).toBe("\\begin{itemize}\n  \\item a\n  |");
  });

  it("splits \\begin{env}|\\end{env} into three lines", () => {
    const v = editor("  \\begin{equation}|\\end{equation}");
    press(v, "Enter");
    expect(shown(v)).toBe("  \\begin{equation}\n    |\n  \\end{equation}");
  });

  it("doesn't indent the body of document", () => {
    const v = editor("\\begin{document}|");
    press(v, "Enter");
    expect(shown(v)).toBe("\\begin{document}\n|");
  });

  it("indents after an open brace or \\[, and splits {|}", () => {
    const v = editor("\\newcommand{\\x}|");
    type(v, "{");
    press(v, "Enter");
    expect(shown(v)).toBe("\\newcommand{\\x}{\n  |\n}");
    const math = editor("\\[|");
    press(v === math ? v : math, "Enter");
    expect(shown(math)).toBe("\\[\n  |");
  });

  it("keeps the author's indent inside verbatim", () => {
    const v = editor("\\begin{verbatim}\n      code|");
    press(v, "Enter");
    expect(shown(v)).toBe("\\begin{verbatim}\n      code\n      |");
  });
});

describe("closers snap back", () => {
  it("typing \\end{env} on its own line moves it to its \\begin's level", () => {
    const v = editor("\\begin{itemize}\n  \\item a\n  |");
    type(v, "\\end{itemize}");
    expect(v.state.doc.toString()).toBe("\\begin{itemize}\n  \\item a\n\\end{itemize}");
  });

  it("works when \\end is picked from the completion list", async () => {
    const v = editor("\\begin{align}\n  x\n  |");
    type(v, "\\end{");
    startCompletion(v);
    await settle();
    expect(currentCompletions(v.state)[0].label).toBe("align");
    press(v, "Enter");
    expect(v.state.doc.toString()).toBe("\\begin{align}\n  x\n\\end{align}");
  });

  it("a closing brace or \\] also snaps back", () => {
    const v = editor("\\[\n  x\n  |");
    type(v, "\\]");
    expect(v.state.doc.toString()).toBe("\\[\n  x\n\\]");
  });

  it("one undo takes back the keystroke and the re-indent together", () => {
    const v = editor("{\n  x\n  |");
    type(v, "}");
    expect(v.state.doc.toString()).toBe("{\n  x\n}");
    undo(v);
    expect(v.state.doc.toString()).toBe("{\n  x\n  ");
  });

  it("leaves comment lines alone", () => {
    const v = editor("\\begin{a}\n      % \\end{a}|");
    press(v, "Enter");
    type(v, "x");
    expect(v.state.doc.toString()).toBe("\\begin{a}\n      % \\end{a}\n  x");
  });
});

describe("Tab, Shift-Tab and Backspace", () => {
  it("Tab inserts one indent at the cursor, to the next stop", () => {
    const v = editor("a|b");
    press(v, "Tab");
    expect(shown(v)).toBe("a |b");
    press(v, "Tab");
    expect(shown(v)).toBe("a   |b");
  });

  it("Tab and Shift-Tab indent and outdent selected lines", () => {
    const v = editor("<one\ntwo>");
    press(v, "Tab");
    expect(v.state.doc.toString()).toBe("  one\n  two");
    press(v, "Tab", { shiftKey: true });
    expect(v.state.doc.toString()).toBe("one\ntwo");
  });

  it("Backspace in the leading whitespace removes a whole indent", () => {
    const v = editor("  a\n    |x");
    press(v, "Backspace");
    expect(shown(v)).toBe("  a\n  |x");
    press(v, "Backspace");
    expect(shown(v)).toBe("  a\n|x");
    const four = editor("        |x");
    press(four, "Backspace");
    expect(shown(four)).toBe("    |x");
    const mid = editor("a  |b");
    press(mid, "Backspace");
    expect(shown(mid)).toBe("a |b");
  });
});

describe("indent unit", () => {
  it("follows the file, and snippets use it", async () => {
    expect(getIndentUnit(editor("a\n\tb").state)).toBe(4);
    const tabs = editor("x\n\ty\n|");
    expect(tabs.state.facet(EditorState.tabSize)).toBe(4);
    type(tabs, "\\begin{itemize}");
    press(tabs, "Enter");
    expect(shown(tabs)).toBe("x\n\ty\n\\begin{itemize}\n\t|");

    const four = editor("a\n    b\n|");
    type(four, "\\begin");
    startCompletion(four);
    await settle();
    press(four, "Enter");
    expect(four.state.doc.toString()).toBe("a\n    b\n\\begin{env}\n    \n\\end{env}");
  });
});

describe("re-indent selection (⌥⌘\\)", () => {
  it("nests environments correctly", () => {
    const v = editor(
      "<\\begin{document}\n\\begin{itemize}\n\\item a\n\\begin{enumerate}\n\\item b\n\\end{enumerate}\n\\end{itemize}\n\\end{document}>",
    );
    indentSelection(v);
    expect(v.state.doc.toString()).toBe(
      "\\begin{document}\n\\begin{itemize}\n  \\item a\n  \\begin{enumerate}\n    \\item b\n  \\end{enumerate}\n\\end{itemize}\n\\end{document}",
    );
  });

  it("is bound to Mod-Alt-\\", () => {
    const v = editor("<\\begin{a}\nx\n\\end{a}>");
    expect(press(v, "\\", { ctrlKey: true, altKey: true })).toBe(true);
    expect(v.state.doc.toString()).toBe("\\begin{a}\n  x\n\\end{a}");
  });
});

describe("hanging indent", () => {
  it("hangs wrapped rows at the line's indentation, and under an \\item's text", () => {
    expect(hangColumns("    plain text", 4)).toBe(4);
    expect(hangColumns("\tx", 4)).toBe(4);
    expect(hangColumns("  \\item long text", 4)).toBe(8);
    expect(hangColumns("\\item[a)] x", 4)).toBe(10);
    expect(hangColumns("flush", 4)).toBe(0);
  });

  it("marks indented lines with their hang", () => {
    const v = editor("\\begin{itemize}\n  \\item text\n\\end{itemize}");
    const lines = [...v.contentDOM.querySelectorAll(".cm-line")];
    expect(lines[0].classList.contains("cm-hanging")).toBe(false);
    expect(lines[1].classList.contains("cm-hanging")).toBe(true);
    expect((lines[1] as HTMLElement).style.getPropertyValue("--hang")).toBe("8ch");
  });
});

describe("Tab with completion and snippets", () => {
  it("still accepts a completion and moves between snippet stops", async () => {
    const v = editor("  $|$");
    type(v, "\\fra");
    startCompletion(v);
    await settle();
    expect(press(v, "Tab")).toBe(true);
    expect(v.state.doc.toString()).toBe("  $\\frac{num}{den}$");
    type(v, "a");
    press(v, "Tab");
    type(v, "b");
    expect(v.state.doc.toString()).toBe("  $\\frac{a}{b}$");
  });
});
