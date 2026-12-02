/**
 * Pure helpers behind the editor's completion popup: what is being typed at the cursor,
 * and what a project's files define (labels, bibliography keys, macros, environments).
 * No CodeMirror here; infrastructure/editor/latexCompletion turns these into suggestions.
 */

/** What the text before the cursor is asking for, and where the replaced text starts. */
export type CompletionContext =
  /** `\fra|`: a command name. `from` is the backslash. */
  | { kind: "command"; from: number; prefix: string }
  /** `\begin{fig|` or `\end{fig|`. `from` is the name's start; `commandFrom` the backslash. */
  | { kind: "environment"; from: number; prefix: string; opening: boolean; commandFrom: number }
  /** `\ref{fig:|`, `\cref{a,b|`: one label. `from` is that label's start. */
  | { kind: "label"; from: number; prefix: string }
  /** `\cite{a,b|`, `\citep[p.~3]{|`: one key. */
  | { kind: "citation"; from: number; prefix: string }
  /** `\input{chap|`, `\includegraphics[width=…]{img/|`. */
  | { kind: "file"; from: number; prefix: string; command: "input" | "include" | "graphics" };

const LABEL_COMMANDS = "ref|eqref|pageref|cref|Cref|cpageref|autoref|nameref|vref|Vref|labelcref|crefrange|Crefrange";

const ENVIRONMENT = /\\(begin|end)\s*\{([^{}\\\s]*)$/;
const LABEL = new RegExp(`\\\\(?:${LABEL_COMMANDS})\\*?\\{([^{}]*)$`);
/** Any \…cite… command (\cite, \citep, \parencite, \Textcite, \autocites, \nocite), optional args. */
const CITATION = /\\(?:[a-zA-Z]*cite[a-zA-Z]*|nocite)\*?(?:\s*\[[^\]]*\]){0,2}\s*\{([^{}]*)$/;
const FILE = /\\(input|include|includeonly|subfile|includegraphics)\*?(?:\s*\[[^\]]*\])?\s*\{([^{}]*)$/;
const COMMAND = /\\([a-zA-Z@]*\*?)$/;

/**
 * The completion context at the end of `before` (a line's text up to the cursor), whose
 * first character sits at `lineFrom` in the document. Null inside a `%` comment or when
 * nothing applies.
 */
export function completionContext(before: string, lineFrom = 0): CompletionContext | null {
  if (commentStart(before) >= 0) return null;
  const at = (offset: number) => lineFrom + offset;

  const env = ENVIRONMENT.exec(before);
  if (env) {
    const prefix = env[2];
    return {
      kind: "environment",
      from: at(before.length - prefix.length),
      prefix,
      opening: env[1] === "begin",
      commandFrom: at(env.index),
    };
  }

  for (const [pattern, kind] of [
    [LABEL, "label"],
    [CITATION, "citation"],
  ] as const) {
    const match = pattern.exec(before);
    if (match) {
      // Several keys: only the one after the last comma, without its leading spaces.
      const prefix = match[1].slice(match[1].lastIndexOf(",") + 1).replace(/^\s+/, "");
      return { kind, from: at(before.length - prefix.length), prefix };
    }
  }

  const file = FILE.exec(before);
  if (file) {
    const prefix = file[1] === "includeonly" ? file[2].slice(file[2].lastIndexOf(",") + 1).trimStart() : file[2];
    const command = file[1] === "includegraphics" ? "graphics" : file[1] === "include" || file[1] === "includeonly" ? "include" : "input";
    return { kind: "file", from: at(before.length - prefix.length), prefix, command };
  }

  const command = COMMAND.exec(before);
  // `\\` is a line break, not the start of a command.
  if (command && !isEscaped(before, command.index)) {
    return { kind: "command", from: at(command.index), prefix: command[1] };
  }
  return null;
}

/** Where a `%` comment starts in `line`, or -1. `\%` is a percent sign, not a comment. */
export function commentStart(line: string): number {
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "%" && !isEscaped(line, i)) return i;
  }
  return -1;
}

/** True when the character at `index` follows an odd number of backslashes. */
function isEscaped(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i -= 1) slashes += 1;
  return slashes % 2 === 1;
}

/** `text` with every `%` comment removed (line breaks kept, so offsets per line stay meaningful). */
export function stripComments(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const start = commentStart(line);
      return start < 0 ? line : line.slice(0, start);
    })
    .join("\n");
}

/** Every `\label{…}` in a .tex file, in order, without duplicates. */
export function scanLabels(text: string): string[] {
  const labels = new Set<string>();
  for (const match of stripComments(text).matchAll(/\\label\s*\{([^{}]+)\}/g)) labels.add(match[1].trim());
  return [...labels];
}

/** A command the project defines. `args` counts the required arguments. */
export type DefinedCommand = { name: string; args: number; optional: boolean };

/** What a .tex file defines for the completion lists. */
export type Definitions = { commands: DefinedCommand[]; environments: string[] };

const NEW_COMMAND =
  /\\(?:newcommand|renewcommand|providecommand|DeclareRobustCommand)\*?\s*(?:\{\s*\\([a-zA-Z@]+)\s*\}|\\([a-zA-Z@]+))\s*(?:\[(\d)\])?\s*(\[)?/g;
const MATH_OPERATOR = /\\DeclareMathOperator\*?\s*(?:\{\s*\\([a-zA-Z@]+)\s*\}|\\([a-zA-Z@]+))/g;
const DEF = /\\(?:def|gdef|edef|xdef)\s*\\([a-zA-Z@]+)((?:#\d)*)/g;
const NEW_ENVIRONMENT = /\\(?:newenvironment|renewenvironment|newtheorem)\*?\s*\{([^{}]+)\}/g;

/** Commands and environments defined with \newcommand, \DeclareMathOperator, \def, \newenvironment, \newtheorem. */
export function scanDefinitions(text: string): Definitions {
  const source = stripComments(text);
  const commands = new Map<string, DefinedCommand>();
  for (const m of source.matchAll(NEW_COMMAND)) {
    const total = m[3] ? Number(m[3]) : 0;
    // A default value ([…] after the count) makes the first argument optional.
    const optional = Boolean(m[4]) && total > 0;
    commands.set(m[1] ?? m[2], { name: m[1] ?? m[2], args: optional ? total - 1 : total, optional });
  }
  for (const m of source.matchAll(MATH_OPERATOR)) commands.set(m[1] ?? m[2], { name: m[1] ?? m[2], args: 0, optional: false });
  for (const m of source.matchAll(DEF)) {
    if (!commands.has(m[1])) commands.set(m[1], { name: m[1], args: m[2].length / 2, optional: false });
  }
  const environments = new Set<string>();
  for (const m of source.matchAll(NEW_ENVIRONMENT)) environments.add(m[1].trim());
  return { commands: [...commands.values()], environments: [...environments] };
}

/** One entry of a .bib file, with what the popup shows next to its key. */
export type BibEntry = { key: string; type: string; author: string; year: string; title: string };

/** The entries of a .bib file. Tolerant: a malformed entry is skipped, not fatal. */
export function scanBib(text: string): BibEntry[] {
  const entries: BibEntry[] = [];
  const head = /@([a-zA-Z]+)\s*[{(]\s*([^,\s{}()]+)\s*,/g;
  let match: RegExpExecArray | null;
  while ((match = head.exec(text))) {
    const type = match[1].toLowerCase();
    if (type === "string" || type === "comment" || type === "preamble") continue;
    const bodyStart = head.lastIndex;
    const bodyEnd = closingDelimiter(text, match.index + match[0].search(/[{(]/));
    const body = text.slice(bodyStart, bodyEnd < 0 ? text.length : bodyEnd);
    const fields = bibFields(body);
    entries.push({
      key: match[2],
      type,
      author: shortAuthors(fields.get("author") ?? fields.get("editor") ?? ""),
      year: (fields.get("year") ?? fields.get("date") ?? "").slice(0, 4),
      title: fields.get("title") ?? "",
    });
    if (bodyEnd > 0) head.lastIndex = bodyEnd;
  }
  return entries;
}

/** The index of the `}` or `)` closing the entry opened at `open`, or -1. */
function closingDelimiter(text: string, open: number): number {
  const paren = text[open] === "(";
  let depth = 0;
  for (let i = open + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      if (depth === 0) return paren ? -1 : i;
      depth -= 1;
    } else if (ch === ")" && paren && depth === 0) return i;
  }
  return -1;
}

/** `name = {value}`, `name = "value"` and `name = 2024` pairs, values cleaned of braces. */
function bibFields(body: string): Map<string, string> {
  const fields = new Map<string, string>();
  const name = /([a-zA-Z_-]+)\s*=\s*/g;
  let m: RegExpExecArray | null;
  while ((m = name.exec(body))) {
    let i = name.lastIndex;
    let value = "";
    if (body[i] === "{") {
      let depth = 0;
      const start = i;
      for (; i < body.length; i += 1) {
        if (body[i] === "{") depth += 1;
        else if (body[i] === "}" && --depth === 0) break;
      }
      value = body.slice(start + 1, i);
      i += 1;
    } else if (body[i] === '"') {
      const end = body.indexOf('"', i + 1);
      value = body.slice(i + 1, end < 0 ? body.length : end);
      i = end < 0 ? body.length : end + 1;
    } else {
      const bare = /^[^,}\n]*/.exec(body.slice(i))?.[0] ?? "";
      value = bare;
      i += bare.length;
    }
    fields.set(m[1].toLowerCase(), value.replace(/[{}]/g, "").replace(/\s+/g, " ").trim());
    name.lastIndex = i;
  }
  return fields;
}

/** "Knuth, Donald E. and Lamport, Leslie" → "Knuth & Lamport"; three or more → "Knuth et al.". */
export function shortAuthors(authors: string): string {
  if (!authors) return "";
  const names = authors.split(/\s+and\s+/i).map((name) => {
    const trimmed = name.trim();
    if (trimmed.includes(",")) return trimmed.slice(0, trimmed.indexOf(",")).trim();
    const parts = trimmed.split(/\s+/);
    return parts[parts.length - 1];
  });
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names[0]} et al.`;
}

/**
 * A command's insertion as a CodeMirror snippet: `\frac{${num}}{${den}}`. `args` is
 * `{num}{den}` from the catalogue; a literal `\{` in it is escaped for the snippet parser.
 */
export function commandSnippet(name: string, args: string): string {
  const escaped = `\\${name}`.replace(/\\([{}])/g, "\\\\$1");
  return escaped + args.replace(/\{([^{}]*)\}/g, (_, field: string) => `{\${${field}}}`);
}

/** `${}` stops for a project command's required arguments: `\R` → `\R`, `\norm{${}}`. */
export function definedSnippet(command: DefinedCommand): string {
  return `\\${command.name}${"{${}}".repeat(command.args)}`;
}
