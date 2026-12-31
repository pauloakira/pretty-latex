import { vi } from "vitest";
import type { DiskChange, Files, UnsavedAnswer } from "../domain/files";
import type { ProjectEntry, Session } from "../domain/project";

/**
 * An in-memory `Files` for tests: a map of path → text, scripted dialog answers, and a
 * session slot. Every method is a vi.fn so tests can assert on calls.
 */
export function memoryFiles(initial: Record<string, string> = {}, session: Session | null = null) {
  const disk = new Map(Object.entries(initial));
  const state = {
    session,
    /** What the next dialogs answer. */
    nextFile: null as string | null,
    nextFolder: null as string | null,
    nextSavePath: null as string | null,
    discard: true,
    pending: [] as string[],
    openRequest: null as ((paths: string[]) => void) | null,
    drop: null as ((paths: string[]) => void) | null,
    /** Another window that has this folder open. */
    otherWindowRoot: null as string | null,
    /** What the Save / Don't Save / Cancel question answers. */
    unsavedAnswer: "cancel" as UnsavedAnswer,
    closeRequested: null as (() => Promise<boolean>) | null,
    quitRequested: null as (() => void) | null,
    /** Set when the window really closed (its close handler said yes). */
    windowClosed: false,
    /** What "save over a file changed on disk?" answers. */
    overwrite: false,
    /** The last folders and files the window asked to watch. */
    watched: { roots: [] as string[], files: [] as string[] },
    diskChange: null as ((change: DiskChange) => void) | null,
    focus: null as (() => void) | null,
  };

  const listProject = (root: string): ProjectEntry[] => {
    const build = (dir: string): ProjectEntry[] => {
      const prefix = `${dir}/`;
      const names = new Set<string>();
      for (const path of disk.keys()) if (path.startsWith(prefix)) names.add(path.slice(prefix.length).split("/")[0]);
      return [...names].sort().map((name) => {
        const path = prefix + name;
        const isDir = !disk.has(path);
        return { name, path, isDir, children: isDir ? build(path) : [] };
      });
    };
    return build(root);
  };

  const files = {
    pickFile: vi.fn(async () => state.nextFile),
    pickFolder: vi.fn(async () => state.nextFolder),
    pickSavePath: vi.fn(async (_defaultPath: string) => state.nextSavePath),
    confirmDiscard: vi.fn(async (_title: string) => state.discard),
    readText: vi.fn(async (path: string) => {
      const text = disk.get(path);
      if (text === undefined) throw new Error(`Couldn't read ${path}`);
      return text;
    }),
    confirmOverwrite: vi.fn(async (_title: string) => state.overwrite),
    readIfExists: vi.fn(async (path: string) => disk.get(path) ?? null),
    readBytes: vi.fn(async (path: string) => {
      const text = disk.get(path);
      if (text === undefined) throw new Error(`Couldn't read ${path}`);
      return new TextEncoder().encode(text);
    }),
    writeText: vi.fn(async (path: string, text: string) => {
      disk.set(path, text);
    }),
    listProject: vi.fn(async (root: string) => {
      if (![...disk.keys()].some((p) => p.startsWith(`${root}/`))) throw new Error(`${root} doesn't exist`);
      return listProject(root);
    }),
    scanProject: vi.fn(async (root: string) => {
      const inside = [...disk.keys()].filter((p) => p.startsWith(`${root}/`) && !p.startsWith(`${root}/build/`));
      if (inside.length === 0) throw new Error(`${root} doesn't exist`);
      return {
        sources: inside.filter((p) => /\.(tex|ltx|sty|cls|bib)$/i.test(p)).map((path) => ({ path, text: disk.get(path) ?? "" })),
        files: inside.filter((p) => /\.(tex|ltx|png|jpe?g|pdf|eps|svg)$/i.test(p)),
      };
    }),
    watch: vi.fn(async (roots: string[], watchedFiles: string[]) => {
      state.watched = { roots, files: watchedFiles };
    }),
    onDiskChange: vi.fn(async (handler: (change: DiskChange) => void) => {
      state.diskChange = handler;
      return () => {
        state.diskChange = null;
      };
    }),
    onFocus: vi.fn(async (handler: () => void) => {
      state.focus = handler;
      return () => {
        state.focus = null;
      };
    }),
    loadSession: vi.fn(async () => state.session),
    saveSession: vi.fn(async (next: Session) => {
      state.session = next;
    }),
    takePendingFiles: vi.fn(async () => state.pending.splice(0)),
    onOpenRequest: vi.fn(async (handler: (paths: string[]) => void) => {
      state.openRequest = handler;
      return () => {
        state.openRequest = null;
      };
    }),
    openWindow: vi.fn(async (_folder: string | null) => undefined),
    setWindowProjects: vi.fn(async (_roots: string[]) => undefined),
    focusProjectWindow: vi.fn(async (root: string) => root === state.otherWindowRoot),
    isFolder: vi.fn(async (path: string) => {
      if (disk.has(path)) return false;
      if ([...disk.keys()].some((p) => p.startsWith(`${path}/`))) return true;
      throw new Error(`${path} doesn't exist`);
    }),
    revealInFinder: vi.fn(async (_path: string) => undefined),
    onDrop: vi.fn(async (handler: (paths: string[]) => void) => {
      state.drop = handler;
      return () => {
        state.drop = null;
      };
    }),
    askUnsaved: vi.fn(async (_titles: string[], _quitting: boolean) => state.unsavedAnswer),
    // Like Tauri: the close-requested handler decides whether the window goes.
    closeWindow: vi.fn(async () => {
      state.windowClosed = state.closeRequested ? await state.closeRequested() : true;
    }),
    onCloseRequested: vi.fn(async (handler: () => Promise<boolean>) => {
      state.closeRequested = handler;
      return () => {
        state.closeRequested = null;
      };
    }),
    onQuitRequested: vi.fn(async (handler: () => void) => {
      state.quitRequested = handler;
      return () => {
        state.quitRequested = null;
      };
    }),
    continueQuit: vi.fn(async () => undefined),
    setUnsavedCount: vi.fn(async (_count: number) => undefined),
  } satisfies Files;

  return { files, disk, state };
}
