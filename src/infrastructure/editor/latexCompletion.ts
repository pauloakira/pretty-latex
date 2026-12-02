import {
  acceptCompletion,
  autocompletion,
  snippet,
  snippetCompletion,
  type Completion,
  type CompletionContext as EditorCompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { EditorState, Prec, type Extension } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import type { ProjectIndex } from "../../application/completionIndex";
import {
  commandSnippet,
  completionContext,
  definedSnippet,
  stripComments,
  type CompletionContext,
} from "../../domain/completion";
import { CATALOGUE_COMMANDS, CATALOGUE_ENVIRONMENTS, type CatalogueEnvironment } from "../../domain/latexCatalogue";

/** The project index for the document being edited, given its current text. */
export type IndexProvider = (text: string) => ProjectIndex;

/** The suggestions' `type`, which picks the icon (`.cm-completionIcon-<type>`). */
type Kind = "command" | "math" | "symbol" | "environment" | "label" | "citation" | "file" | "macro";

/** Rows whose detail stays visible on every row, not just the selected one. */
const KEEP_DETAIL = "cm-completion-keep-detail";

const ENV_TEMPLATES = new Map(CATALOGUE_ENVIRONMENTS.map((env) => [env.name, env]));

/** `\begin` itself: a matching \end and the cursor inside, the name typed once for both. */
const BEGIN_SNIPPET = "\\begin{${env}}\n\t${}\n\\end{${env}}";

/** Catalogue commands as snippets with tab stops, built once. */
const CATALOGUE_OPTIONS: readonly Completion[] = (() => {
  const seen = new Set<string>();
  const options: Completion[] = [];
  for (const command of CATALOGUE_COMMANDS) {
    if (seen.has(command.name)) continue;
    seen.add(command.name);
    const template = command.name === "begin" ? BEGIN_SNIPPET : commandSnippet(command.name, command.args);
    options.push(
      snippetCompletion(template, {
        label: `\\${command.name}`,
        detail: command.detail,
        type: command.kind,
        // Common structure first when letters tie: \section over \sec.
        boost: command.name === "begin" ? 2 : 0,
      }),
    );
  }
  return options;
})();

/** The snippet for a whole environment: `\begin{figure}[${htbp}] … \end{figure}`. */
export function environmentSnippet(name: string, env?: CatalogueEnvironment): string {
  const escaped = name.replace(/[{}]/g, "\\$&");
  const body = env?.template?.body ?? ["\t${}"];
  return [`\\begin{${escaped}}${env?.template?.after ?? ""}`, ...body, `\\end{${escaped}}`].join("\n");
}

/**
 * The editor's completion popup (VS Code / LaTeX Workshop-style): commands after `\`,
 * environment names in \begin{…}/\end{…}, labels in \ref{…}, bibliography keys in \cite{…}
 * and paths in \input{…}/\includegraphics{…}. Tab or Enter accepts, Esc closes; Tab still
 * indents when the popup is closed.
 */
export function latexCompletion(getIndex: IndexProvider): Extension {
  const source = (context: EditorCompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const found = completionContext(line.text.slice(0, context.pos - line.from), line.from);
    if (!found) return null;
    const projectIndex = getIndex(context.state.doc.toString());
    switch (found.kind) {
      case "command":
        return commandResult(found, projectIndex);
      case "environment":
        return environmentResult(context.state, found, projectIndex);
      case "label":
        return {
          from: found.from,
          validFor: /^[^{},\s]*$/,
          options: projectIndex.labels.map((label) => ({
            label: label.name,
            detail: label.file,
            type: "label" satisfies Kind,
          })),
        };
      case "citation":
        return {
          from: found.from,
          validFor: /^[^{},\s]*$/,
          options: projectIndex.citations.map((entry) => ({
            label: entry.key,
            detail: [[entry.author, entry.year].filter(Boolean).join(" "), entry.title].filter(Boolean).join(" · "),
            type: "citation" satisfies Kind,
          })),
        };
      case "file":
        return fileResult(found, projectIndex);
    }
  };

  return [
    autocompletion({
      override: [source],
      icons: true,
      maxRenderedOptions: 60,
      optionClass: (option) => (option.type === "label" || option.type === "citation" || option.type === "file" ? KEEP_DETAIL : ""),
    }),
    // Same-named snippet stops are edited together (\begin{env} … \end{env}), which takes
    // one cursor per stop.
    EditorState.allowMultipleSelections.of(true),
    // Tab accepts like Enter, ahead of indentWithTab (which still runs when nothing is open).
    Prec.highest(keymap.of([{ key: "Tab", run: acceptCompletion }])),
  ];
}

function commandResult(found: Extract<CompletionContext, { kind: "command" }>, index: ProjectIndex): CompletionResult {
  const defined = index.commands.map((command) =>
    snippetCompletion(definedSnippet(command), {
      label: `\\${command.name}`,
      detail: command.args ? `project command, ${command.args} argument${command.args > 1 ? "s" : ""}` : "project command",
      type: "macro" satisfies Kind,
      boost: 1,
    }),
  );
  const definedNames = new Set(defined.map((option) => option.label));
  return {
    from: found.from,
    validFor: /^\\[a-zA-Z@]*\*?$/,
    options: [...defined, ...CATALOGUE_OPTIONS.filter((option) => !definedNames.has(option.label))],
  };
}

function environmentResult(
  state: EditorState,
  found: Extract<CompletionContext, { kind: "environment" }>,
  index: ProjectIndex,
): CompletionResult {
  const names = new Set([...index.environments, ...CATALOGUE_ENVIRONMENTS.map((env) => env.name)]);
  const after = state.doc.sliceString(found.from, Math.min(state.doc.length, found.from + 20_000));
  const innermost = found.opening ? null : openEnvironment(state.doc.sliceString(Math.max(0, found.from - 50_000), found.from));
  if (innermost) names.add(innermost);

  const options: Completion[] = [...names].map((name) => ({
    label: name,
    detail: ENV_TEMPLATES.get(name)?.detail ?? (index.environments.includes(name) ? "project environment" : undefined),
    type: "environment" satisfies Kind,
    // \end{: the environment still open here comes first.
    boost: name === innermost ? 50 : 0,
    apply: (view: EditorView, _completion: Completion, from: number, to: number) =>
      applyEnvironment(view, found, name, after, from, to),
  }));
  return { from: found.from, validFor: /^[^{}\\\s]*$/, options };
}

/**
 * Inserting an environment name. After a fresh `\begin{` (nothing closing it yet, only
 * its auto-closed `}`, or what `\begin`'s own snippet left) the whole block goes in: `\begin{name}` … `\end{name}`,
 * with the full template for figure, table, equation and the like. Inside an existing
 * \begin{…} or after \end{ only the name changes.
 */
function applyEnvironment(
  view: EditorView,
  found: Extract<CompletionContext, { kind: "environment" }>,
  name: string,
  after: string,
  from: number,
  to: number,
): void {
  const typed = after.slice(0, to - from);
  const rest = after.slice(to - from);
  if (found.opening) {
    // What \begin's snippet leaves behind: `}`, an empty line, and `\end{typed}`.
    const leftover = new RegExp(`^\\}\\n[ \\t]*\\n[ \\t]*\\\\end\\{${escapeRegExp(typed)}\\}`).exec(rest);
    // Or just the `}` auto-closed after `\begin{`, ending the line, with no \end for it yet.
    const autoClosed = /^\}[ \t]*(?=\n|$)/.exec(rest);
    const fresh = !rest.startsWith("}") || (autoClosed && !closesBefore(rest, typed));
    if (leftover || fresh) {
      const end = to + (leftover?.[0].length ?? autoClosed?.[0].length ?? 0);
      snippet(environmentSnippet(name, ENV_TEMPLATES.get(name)))(view, null, found.commandFrom, end);
      return;
    }
  }
  const close = rest.startsWith("}") ? "" : "}";
  view.dispatch({
    changes: { from, to, insert: name + close },
    selection: { anchor: from + name.length + close.length },
    userEvent: "input.complete",
  });
}

/** The innermost environment opened and not yet closed in `text`. */
export function openEnvironment(text: string): string | null {
  const stack: string[] = [];
  for (const m of stripComments(text).matchAll(/\\(begin|end)\s*\{([^{}]+)\}/g)) {
    if (m[1] === "begin") stack.push(m[2]);
    else {
      const at = stack.lastIndexOf(m[2]);
      if (at >= 0) stack.length = at;
    }
  }
  return stack.at(-1) ?? null;
}

/**
 * True when `text` holds the \end of the \begin being typed: the first \end without a
 * \begin of its own, named like it (`\begin{fig|}` … `\end{figure}`). An enclosing
 * environment's \end (`\end{document}`) doesn't count.
 */
function closesBefore(text: string, typed: string): boolean {
  let depth = 0;
  for (const m of stripComments(text).matchAll(/\\(begin|end)\s*\{([^{}]*)\}/g)) {
    if (m[1] === "begin") depth += 1;
    else if (depth > 0) depth -= 1;
    else return m[2] === "" || (typed !== "" && m[2].startsWith(typed));
  }
  return false;
}

function fileResult(found: Extract<CompletionContext, { kind: "file" }>, index: ProjectIndex): CompletionResult {
  const graphics = found.command === "graphics";
  const options = index.files
    .filter((path) => (/\.(tex|ltx)$/i.test(path) ? !graphics : graphics))
    // LaTeX adds .tex itself; \include wants it left off.
    .map((path) => ({ label: graphics ? path : path.replace(/\.tex$/i, ""), type: "file" satisfies Kind }));
  return { from: found.from, validFor: /^[^{}]*$/, options };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
