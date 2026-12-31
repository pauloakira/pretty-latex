import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { ask, message, open, save } from "@tauri-apps/plugin-dialog";
import type { DiskChange, Files, ProjectScan } from "../../domain/files";
import { parseSession, type ProjectEntry, type Session } from "../../domain/project";

const SOURCE_FILTERS = [
  { name: "LaTeX", extensions: ["tex", "ltx", "bib", "sty", "cls", "bst", "dtx", "ins"] },
  { name: "Text", extensions: ["txt", "md"] },
];

/** Tauri commands reject with a plain string; turn it into an Error. */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
}

/** The file port over the Rust commands in src-tauri/src/files.rs and the dialog plugin. */
export const tauriFiles: Files = {
  async pickFile(defaultDir) {
    const picked = await open({ multiple: false, directory: false, defaultPath: defaultDir, filters: SOURCE_FILTERS });
    return typeof picked === "string" ? picked : null;
  },
  async pickFolder() {
    const picked = await open({ multiple: false, directory: true });
    return typeof picked === "string" ? picked : null;
  },
  async pickSavePath(defaultPath) {
    return (await save({ defaultPath, filters: SOURCE_FILTERS })) ?? null;
  },
  confirmDiscard(title) {
    return ask(`${title} has unsaved changes. Close it without saving?`, {
      title: "Unsaved changes",
      kind: "warning",
      okLabel: "Don't Save",
      cancelLabel: "Cancel",
    });
  },
  confirmOverwrite(title) {
    return ask(`${title} was changed on disk by another program since you opened it. Save over it with your version?`, {
      title: "Changed on disk",
      kind: "warning",
      okLabel: "Overwrite",
      cancelLabel: "Cancel",
    });
  },

  readText: (path) => call<string>("read_text_file", { path }),
  readIfExists: (path) => call<string | null>("read_text_if_exists", { path }),
  // A raw IPC response: arrives as an ArrayBuffer, not JSON.
  readBytes: async (path) => new Uint8Array(await call<ArrayBuffer>("read_file_bytes", { path })),
  writeText: (path, text) => call<void>("write_text_file", { path, contents: text }),
  listProject: (root) => call<ProjectEntry[]>("list_project", { root }),
  scanProject: (root) => call<ProjectScan>("scan_project", { root }),

  watch: (roots, files) => call<void>("watch_paths", { roots, files }),
  // Sent to this window only, by src-tauri/src/watch.rs.
  onDiskChange: (handler) =>
    getCurrentWebviewWindow().listen<DiskChange>("disk-changed", (event) => handler(event.payload)),
  onFocus: (handler) =>
    getCurrentWebviewWindow().onFocusChanged((event) => {
      if (event.payload) handler();
    }),

  async loadSession() {
    const raw = await call<string | null>("read_session");
    if (raw === null) return null;
    try {
      return parseSession(JSON.parse(raw));
    } catch {
      return null;
    }
  },
  saveSession: (session: Session) => call<void>("write_session", { contents: JSON.stringify(session) }),

  takePendingFiles: () => call<string[]>("take_pending_files"),
  // This window's events only: the app sends each file to the window that should open it.
  onOpenRequest: (handler) =>
    getCurrentWebviewWindow().listen<string[]>("open-files", (event) => handler(event.payload)),

  openWindow: (folder) => call<void>("open_window", { folder }),
  setWindowProjects: (roots) => call<void>("set_window_projects", { roots }),
  focusProjectWindow: (root) => call<boolean>("focus_project_window", { root }),
  isFolder: (path) => call<boolean>("is_folder", { path }),
  revealInFinder: (path) => call<void>("reveal_in_finder", { path }),
  onDrop: (handler) =>
    getCurrentWebviewWindow().onDragDropEvent((event) => {
      if (event.payload.type === "drop") handler(event.payload.paths);
    }),
  async askUnsaved(titles, quitting) {
    const what = titles.length === 1 ? `${titles[0]} has` : `${titles.length} files have`;
    const answer = await message(`${what} unsaved changes. Save before ${quitting ? "quitting" : "closing"}?`, {
      title: "Unsaved changes",
      kind: "warning",
      buttons: { yes: "Save", no: "Don't Save", cancel: "Cancel" },
    });
    return answer === "Save" ? "save" : answer === "Don't Save" ? "discard" : "cancel";
  },
  closeWindow: () => getCurrentWebviewWindow().close(),
  onCloseRequested: (handler) =>
    getCurrentWebviewWindow().onCloseRequested(async (event) => {
      if (!(await handler().catch(() => false))) event.preventDefault();
    }),
  onQuitRequested: (handler) => getCurrentWebviewWindow().listen("quit-requested", () => handler()),
  continueQuit: () => call<void>("continue_quit"),
  setUnsavedCount: (count) => call<void>("set_window_unsaved", { count }),
};
