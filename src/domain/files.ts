import type { ProjectEntry, Session } from "./project";

/** What the completion index reads from a project folder in one go (skips build/). */
export type ProjectScan = {
  /** Every .tex, .sty, .cls and .bib file's text (large ones left out). */
  sources: { path: string; text: string }[];
  /** Paths of the .tex files and images, for `\input` and `\includegraphics`. */
  files: string[];
};

/**
 * Changes another program made on disk, in one burst: the paths (files or folders), or
 * `everything` when there were too many to list.
 */
export type DiskChange = { paths: string[]; everything: boolean };

/** The answer to "these files have unsaved changes": save them, throw them away, or stop. */
export type UnsavedAnswer = "save" | "discard" | "cancel";

/**
 * Port: everything the app needs from the file system and native dialogs. The Tauri
 * adapter lives in infrastructure/files; tests use an in-memory one. Failures reject with
 * an Error whose message is fit to show the user.
 */
export interface Files {
  /** Native open dialog for a source file; null when cancelled. */
  pickFile(defaultDir?: string): Promise<string | null>;
  /** Native open dialog for a folder; null when cancelled. */
  pickFolder(): Promise<string | null>;
  /** Native save dialog, starting at `defaultPath`; null when cancelled. */
  pickSavePath(defaultPath: string): Promise<string | null>;
  /** Ask before throwing away unsaved changes to `title`. True means discard. */
  confirmDiscard(title: string): Promise<boolean>;

  /** Ask before saving over a file another program changed. True means overwrite. */
  confirmOverwrite(title: string): Promise<boolean>;

  readText(path: string): Promise<string>;
  /** The file's text, or null when there's no file there (deleted or renamed). */
  readIfExists(path: string): Promise<string | null>;
  /** Raw bytes, for the built PDF. */
  readBytes(path: string): Promise<Uint8Array>;
  writeText(path: string, text: string): Promise<void>;
  listProject(root: string): Promise<ProjectEntry[]>;
  /** A project's .tex/.bib texts and linkable files, for the editor's completion. */
  scanProject(root: string): Promise<ProjectScan>;

  /**
   * Watch these project folders (and everything in them, but build/ and .git/) and these
   * single files for this window, replacing what it watched before.
   */
  watch(roots: string[], files: string[]): Promise<void>;
  /** Bursts of changes to what this window watches. Resolves to an unsubscribe function. */
  onDiskChange(handler: (change: DiskChange) => void): Promise<() => void>;
  /** The window came to the front (a chance to catch what the watcher missed). */
  onFocus(handler: () => void): Promise<() => void>;

  loadSession(): Promise<Session | null>;
  saveSession(session: Session): Promise<void>;

  /** Files the OS asked to open (double-clicked `.tex`) before the app was listening. */
  takePendingFiles(): Promise<string[]>;
  /** Subscribe to later open requests from the OS. Resolves to an unsubscribe function. */
  onOpenRequest(handler: (paths: string[]) => void): Promise<() => void>;

  /** Opens another window, empty or on `folder`. */
  openWindow(folder: string | null): Promise<void>;
  /** Tells the app this window's project folders (its title, where Finder opens go). */
  setWindowProjects(roots: string[]): Promise<void>;
  /** Brings forward another window that has `root` among its projects; false when none does. */
  focusProjectWindow(root: string): Promise<boolean>;
  /** True for a folder, false for a file; rejects when the path doesn't exist. */
  isFolder(path: string): Promise<boolean>;
  /** Shows `path` selected in a Finder window. */
  revealInFinder(path: string): Promise<void>;
  /** Files and folders dropped on the window. Resolves to an unsubscribe function. */
  onDrop(handler: (paths: string[]) => void): Promise<() => void>;
  /** Save / Don't Save / Cancel for the unsaved files `titles`, before closing or quitting. */
  askUnsaved(titles: string[], quitting: boolean): Promise<UnsavedAnswer>;
  /** Asks this window to close; the close-requested handler runs first. */
  closeWindow(): Promise<void>;
  /**
   * Runs `handler` whenever this window is about to close (red button, ⇧⌘W, Window menu).
   * It resolves true to let it close. Resolves to an unsubscribe function.
   */
  onCloseRequested(handler: () => Promise<boolean>): Promise<() => void>;
  /** The app is quitting (⌘Q) and wants this window to deal with its unsaved files. */
  onQuitRequested(handler: () => void): Promise<() => void>;
  /** This window is ready for the quit: the app asks the next window, or quits. */
  continueQuit(): Promise<void>;
  /** How many files in this window have unsaved changes, so ⌘Q knows whom to ask. */
  setUnsavedCount(count: number): Promise<void>;
}
