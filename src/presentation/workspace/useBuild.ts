import { useCallback, useEffect, useRef, useState } from "react";
import { statusAfter, type Builder, type BuildStatus, type Diagnostic } from "../../domain/build";

/** Saves this close together make one build (save all, or ⌘S pressed twice). */
export const BUILD_DEBOUNCE_MS = 250;

/** One project's latest build: its status, its errors and warnings, and the PDF it made. */
export type ProjectBuild = {
  status: BuildStatus;
  diagnostics: Diagnostic[];
  pdf: string | null;
  /** Bumps with every PDF a build makes, so the pane reloads the same path. */
  pdfVersion: number;
};

export const IDLE_BUILD: ProjectBuild = { status: { kind: "idle" }, diagnostics: [], pdf: null, pdfVersion: 0 };

/**
 * Builds per project (a "scope": a project folder, or a loose file's main file). `request`
 * builds a main file shortly after a save; within a scope a newer request replaces an
 * older one (the Rust side stops the older latexmk), while other scopes build on their own.
 */
export function useBuild(builder: Builder) {
  const [builds, setBuilds] = useState<Readonly<Record<string, ProjectBuild>>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // Only a scope's latest request may update it; earlier ones finish into the void.
  const latest = useRef(new Map<string, number>());
  const nextId = useRef(0);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => clearTimeout(timer));
  }, []);

  const patch = useCallback((scope: string, change: (build: ProjectBuild) => ProjectBuild) => {
    setBuilds((current) => ({ ...current, [scope]: change(current[scope] ?? IDLE_BUILD) }));
  }, []);

  const run = useCallback(
    async (scope: string, main: string, id: number) => {
      const current = () => latest.current.get(scope) === id;
      try {
        const outcome = await builder.build(main);
        if (!current() || outcome.kind === "cancelled") return;
        patch(scope, (build) => ({
          status: statusAfter(outcome),
          diagnostics: outcome.diagnostics,
          pdf: outcome.pdf ?? build.pdf,
          pdfVersion: outcome.pdf ? build.pdfVersion + 1 : build.pdfVersion,
        }));
      } catch (error) {
        if (!current()) return;
        const message = error instanceof Error ? error.message : String(error);
        patch(scope, (build) => ({ ...build, status: { kind: "unavailable", message }, diagnostics: [] }));
      }
    },
    [builder, patch],
  );

  const request = useCallback(
    (scope: string, main: string) => {
      const id = ++nextId.current;
      latest.current.set(scope, id);
      clearTimeout(timers.current.get(scope));
      patch(scope, (build) => ({ ...build, status: { kind: "building" } }));
      timers.current.set(
        scope,
        setTimeout(() => void run(scope, main, id), BUILD_DEBOUNCE_MS),
      );
    },
    [run, patch],
  );

  return { builds, request };
}
