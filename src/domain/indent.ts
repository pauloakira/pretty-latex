/**
 * LaTeX indentation rules, pure (no CodeMirror). A line's indentation is worked out from
 * the nearest code line above it, the way VS Code and Overleaf do: one level deeper after
 * a line that opens something (\begin{env}, a `{`, a trailing `[` or `\[`), one level
 * back for each closer the line starts with (\end{env}, `}`, `]`, `\]`).
 */
import { stripComments } from "./completion";

/** Environments whose body stays at their own level: `document`'s body isn't indented. */
const FLAT_ENVIRONMENTS = new Set(["document"]);

/** Environments whose body is printed as typed: never re-indented. */
export const VERBATIM_ENVIRONMENTS = ["verbatim", "verbatim*", "Verbatim", "lstlisting", "minted", "comment", "filecontents", "filecontents*"];

const VERBATIM = new Set(VERBATIM_ENVIRONMENTS);

/** \begin{x} / \end{x}, the display-math brackets, escaped characters, plain brackets. */
const TOKEN = /\\(begin|end)\s*\{([^{}]*)\}|\\\[|\\\]|\\./g;

/** How a line changes the level of the lines after it, and how many closers it starts with. */
export type LineShape = {
  /** Closers before anything else on the line: they pull the line itself back. */
  leading: number;
  /** Net levels opened by the rest of the line (negative when it closes earlier ones). */
  opens: number;
};

/** Reads a line's openers and closers; `%` comments don't count. */
export function lineShape(line: string): LineShape {
  const code = stripComments(line).replace(/\s+$/, "");
  const trimmed = code.trimStart();
  const leading = leadingClosers(trimmed);
  let opens = 0;
  let braces = 0;
  let squareOpen = 0;
  let squareClose = 0;
  let squareDepth = 0;
  const tokens = new RegExp(TOKEN.source + "|[{}\\[\\]]", "g");
  let m: RegExpExecArray | null;
  while ((m = tokens.exec(code))) {
    const token = m[0];
    if (m[1]) {
      const env = m[2].trim();
      if (FLAT_ENVIRONMENTS.has(env)) continue;
      opens += m[1] === "begin" ? 1 : -1;
    } else if (token === "\\[") opens += 1;
    else if (token === "\\]") opens -= 1;
    else if (token === "{") braces += 1;
    else if (token === "}") braces -= 1;
    else if (token === "[") {
      squareDepth += 1;
      squareOpen += 1;
    } else if (token === "]") {
      if (squareDepth > 0) {
        squareDepth -= 1;
        squareOpen -= 1;
      } else squareClose += 1;
    }
  }
  // `[` and `]` also appear unpaired in prose and intervals ($[0,1)$), so they only count
  // when the line ends with the opener, or starts or ends with the closer.
  if (squareOpen > 0 && code.endsWith("[")) opens += squareOpen;
  if (squareClose > 0 && (trimmed.startsWith("]") || code.endsWith("]"))) opens -= squareClose;
  opens += braces;
  // The leading closers were already applied to this line's own indentation.
  return { leading, opens: opens + leading };
}

/** How many closers `text` (no leading spaces) starts with: \end{…}, }, ], \]. */
export function leadingClosers(text: string): number {
  let count = 0;
  let rest = text;
  for (;;) {
    // \end{name} — also while it's still being typed (`\end{ite`, with its `}` to come).
    const end = /^\\end\b\s*(?:\{([^{}]*)\}?)?/.exec(rest);
    if (end) {
      if (!FLAT_ENVIRONMENTS.has((end[1] ?? "").trim())) count += 1;
    } else if (/^(?:\\\]|\}|\])/.test(rest)) count += 1;
    else break;
    const length = end ? end[0].length : rest.startsWith("\\]") ? 2 : 1;
    rest = rest.slice(length).trimStart();
  }
  return count;
}

/**
 * The indentation column of a line, given the nearest code line above it (`reference`, at
 * `referenceIndent` columns) and the line's own text. Never negative.
 */
export function indentColumn(reference: string | null, referenceIndent: number, line: string, unit: number): number {
  const own = leadingClosers(line.trimStart());
  if (reference === null) return 0;
  const { opens } = lineShape(reference);
  return Math.max(0, referenceIndent + unit * (opens - own));
}

/** True for a line with no code: blank, or only a `%` comment. */
export function isBlankOrComment(line: string): boolean {
  return /^\s*(?:%.*)?$/.test(line);
}

/**
 * The verbatim-like environment `text` ends inside (its \begin with no \end yet), or null.
 * `text` is everything before the line in question.
 */
export function openVerbatim(text: string): string | null {
  let open: string | null = null;
  for (const m of text.matchAll(/\\(begin|end)\s*\{([^{}]*)\}/g)) {
    const env = m[2].trim();
    if (open) {
      if (m[1] === "end" && env === open) open = null;
    } else if (m[1] === "begin" && VERBATIM.has(env)) open = env;
  }
  return open;
}

/** The indent a file already uses: a tab, four spaces or two; two spaces when it has none. */
export function detectIndentUnit(text: string): string {
  let tabs = 0;
  let twos = 0;
  let fours = 0;
  for (const line of text.split("\n")) {
    const lead = /^[ \t]*/.exec(line)?.[0] ?? "";
    if (lead === "" || !/\S/.test(line)) continue;
    if (lead.startsWith("\t")) tabs += 1;
    else if (lead.length % 4 === 0) fours += 1;
    else if (lead.length % 2 === 0) twos += 1;
  }
  if (tabs > twos + fours) return "\t";
  // An indent of 2 or 6 anywhere means a 2-space file; all multiples of 4 mean 4.
  if (twos > 0 || fours === 0) return "  ";
  return "    ";
}
