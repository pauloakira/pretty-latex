import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { Prec, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

/**
 * What auto-closes in LaTeX: `{}`, `[]` and `()`. Not quotes (LaTeX writes ``…'' and
 * `…' asymmetrically) and not `$`: typing `$$` for display math would step over the
 * second dollar instead of opening `$$…$$`, so a pair there does more harm than good.
 * Read by closeBrackets() from the language's data (see latexLanguage).
 */
export const LATEX_BRACKETS = { brackets: ["{", "[", "("], before: ")]}:;>$" };

/**
 * `\{`, `\[` and `\(` are an escaped brace and the openers of display and inline math:
 * their closer is `\}`, `\]` or `\)`, so a bare `}`, `]` or `)` after them would be stray.
 * Typed after an escaping backslash, an opener goes in on its own.
 */
const noPairAfterBackslash = EditorView.inputHandler.of((view, from, to, text) => {
  if (!["{", "[", "("].includes(text) || view.composing) return false;
  const before = view.state.doc.sliceString(Math.max(0, from - 64), from);
  const slashes = /\\*$/.exec(before)?.[0].length ?? 0;
  if (slashes % 2 === 0) return false;
  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + 1 },
    userEvent: "input.type",
    scrollIntoView: true,
  });
  return true;
});

/**
 * Auto-closing brackets: an opener adds its closer (or wraps the selection), typing the
 * closer next to it steps over it, and Backspace between an empty pair deletes both.
 */
export function latexBrackets(): Extension {
  return [Prec.highest(noPairAfterBackslash), closeBrackets(), Prec.high(keymap.of(closeBracketsKeymap))];
}
