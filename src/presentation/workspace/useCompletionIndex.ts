import { useCallback, useEffect, useRef, useState } from "react";
import { CompletionIndex, type ProjectIndex } from "../../application/completionIndex";
import type { Doc } from "../../application/documents";
import type { Files } from "../../domain/files";
import { ownerOf, type OpenProject } from "../../domain/project";

/**
 * Keeps the completion index of every project in the window, off the typing path: each
 * project is scanned when it opens, when its tree is relisted (files added or removed)
 * and when one of its files is saved. Returns the provider the editor calls when its
 * popup opens, for the active tab.
 */
export function useCompletionIndex(
  files: Files,
  projects: readonly OpenProject[],
  docs: readonly Doc[],
  active: Doc | null,
): (text: string) => ProjectIndex {
  const [index] = useState(() => new CompletionIndex());
  const roots = projects.filter((p) => !p.missing).map((p) => p.root);

  const scan = useCallback(
    (root: string) => {
      files
        .scanProject(root)
        .then((result) => index.setScan(root, result))
        // A folder that can't be read just completes from its open tabs.
        .catch(() => undefined);
    },
    [files, index],
  );

  // Opened, relisted (new `entries`) or removed projects.
  const scannedEntries = useRef(new Map<string, OpenProject["entries"]>());
  useEffect(() => {
    const seen = scannedEntries.current;
    for (const project of projects) {
      if (project.missing || seen.get(project.root) === project.entries) continue;
      seen.set(project.root, project.entries);
      scan(project.root);
    }
    const present = new Set(projects.map((p) => p.root));
    for (const root of [...seen.keys()]) {
      if (present.has(root)) continue;
      seen.delete(root);
      index.drop(root);
    }
  }, [projects, scan, index]);

  // Saves: a file's saved text changed (other files may have been rewritten with it).
  const savedTexts = useRef(new Map<string, string>());
  useEffect(() => {
    const stale = new Set<string>();
    for (const doc of docs) {
      if (!doc.path) continue;
      const before = savedTexts.current.get(doc.path);
      if (before !== undefined && before !== doc.savedText) {
        const root = ownerOf(roots, doc.path);
        if (root) stale.add(root);
      }
      savedTexts.current.set(doc.path, doc.savedText);
    }
    for (const root of stale) scan(root);
    // roots is derived from projects, which the docs effect doesn't need to follow.
  }, [docs, scan]);

  // The latest tabs, read when the popup asks rather than on every keystroke.
  const latest = useRef({ docs, active, roots });
  latest.current = { docs, active, roots };

  return useCallback(
    (text: string) => {
      const { docs: open, active: current, roots: openRoots } = latest.current;
      const path = current?.path ?? null;
      const root = path ? ownerOf(openRoots, path) : null;
      return index.index(
        root,
        open.map((doc) => ({ path: doc.path, text: doc.text })),
        { path, text },
      );
    },
    [index],
  );
}
