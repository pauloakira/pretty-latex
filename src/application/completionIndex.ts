import {
  scanBib,
  scanDefinitions,
  scanLabels,
  type BibEntry,
  type DefinedCommand,
} from "../domain/completion";
import type { ProjectScan } from "../domain/files";
import { basename, isInside, relativeTo } from "../domain/project";

/** What the completion popup can offer beyond the built-in catalogue, for one project. */
export type ProjectIndex = {
  /** `\label{…}` names, with the file each is in. */
  labels: { name: string; file: string }[];
  /** Keys from the project's .bib files. */
  citations: BibEntry[];
  /** Commands and environments the project defines. */
  commands: DefinedCommand[];
  environments: string[];
  /** .tex files and images, relative to the project folder. */
  files: string[];
};

export const EMPTY_INDEX: ProjectIndex = { labels: [], citations: [], commands: [], environments: [], files: [] };

/** A file's text, from disk or (for an open tab) from the editor. */
export type SourceText = { path: string | null; text: string };

type Facts = { labels: string[]; citations: BibEntry[]; commands: DefinedCommand[]; environments: string[] };

/**
 * The per-project completion index. Disk scans arrive off the typing path (on project
 * open, save, tree changes) through `setScan`; `index` merges them with the open tabs'
 * live text when the popup asks. Each file's facts are cached by its text, so asking
 * again after a keystroke only rescans the file that changed.
 */
export class CompletionIndex {
  private scans = new Map<string, ProjectScan>();
  private cache = new Map<string, { text: string; facts: Facts }>();

  setScan(root: string, scan: ProjectScan): void {
    this.scans.set(root, scan);
  }

  /** Forgets a project removed from the window. */
  drop(root: string): void {
    this.scans.delete(root);
    for (const path of this.cache.keys()) if (isInside(root, path)) this.cache.delete(path);
  }

  hasScan(root: string): boolean {
    return this.scans.has(root);
  }

  /**
   * Everything `root`'s files offer, with `open` tabs (live text) taking the place of what
   * is on disk. A null root is a loose file: only `current`'s own text counts.
   */
  index(root: string | null, open: readonly SourceText[], current: SourceText): ProjectIndex {
    const texts = new Map<string, string>();
    let files: string[] = [];
    if (root) {
      const scan = this.scans.get(root);
      for (const source of scan?.sources ?? []) texts.set(source.path, source.text);
      for (const doc of open) if (doc.path && isInside(root, doc.path)) texts.set(doc.path, doc.text);
      files = (scan?.files ?? []).map((path) => relativeTo(root, path));
    }
    const facts: { path: string | null; facts: Facts }[] = [...texts]
      .filter(([path]) => path !== current.path)
      .map(([path, text]) => ({ path, facts: this.factsFor(path, text) }));
    facts.push({ path: current.path, facts: this.factsFor(current.path, current.text) });

    const labels = new Map<string, string>();
    const citations = new Map<string, BibEntry>();
    const commands = new Map<string, DefinedCommand>();
    const environments = new Set<string>();
    for (const { path, facts: f } of facts) {
      const file = path ? basename(path) : "this file";
      for (const name of f.labels) if (!labels.has(name)) labels.set(name, file);
      for (const entry of f.citations) if (!citations.has(entry.key)) citations.set(entry.key, entry);
      for (const command of f.commands) commands.set(command.name, command);
      for (const name of f.environments) environments.add(name);
    }
    return {
      labels: [...labels].map(([name, file]) => ({ name, file })),
      citations: [...citations.values()],
      commands: [...commands.values()],
      environments: [...environments],
      files,
    };
  }

  private factsFor(path: string | null, text: string): Facts {
    const cached = path ? this.cache.get(path) : undefined;
    if (cached && cached.text === text) return cached.facts;
    const facts: Facts = path?.toLowerCase().endsWith(".bib")
      ? { labels: [], citations: scanBib(text), commands: [], environments: [] }
      : { labels: scanLabels(text), citations: [], ...scanDefinitions(text) };
    if (path) this.cache.set(path, { text, facts });
    return facts;
  }
}
