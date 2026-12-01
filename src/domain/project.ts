/** One file or folder in the project tree, as the Rust `list_project` command returns it. */
export type ProjectEntry = {
  name: string;
  path: string;
  isDir: boolean;
  children: ProjectEntry[];
};

/** An open folder and the source files in it. */
export type Project = {
  root: string;
  entries: ProjectEntry[];
};

/** The last part of a path: `/a/b/main.tex` → `main.tex`. */
export function basename(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1) || trimmed;
}

/** `path` relative to `root` when it's inside it, else the path unchanged. */
export function relativeTo(root: string | null, path: string): string {
  if (!root) return path;
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/** True when `path` is `root` itself or somewhere inside it (not a sibling like `/p2` for `/p`). */
export function isInside(root: string, path: string): boolean {
  const base = root.replace(/\/+$/, "");
  return path === base || path.startsWith(`${base}/`);
}

/** A project folder open in this window, as the tree shows it. */
export type OpenProject = Project & {
  /** Folded to its root row in the tree. */
  collapsed: boolean;
  /** The folder was gone or unreadable when it was last listed: shown, never opened. */
  missing: boolean;
};

/** The project holding `path`: the deepest root it's inside, or null for a loose file. */
export function ownerOf(roots: readonly string[], path: string): string | null {
  let owner: string | null = null;
  for (const root of roots) if (isInside(root, path) && (owner === null || root.length > owner.length)) owner = root;
  return owner;
}

/** Why `candidate` can't join `roots`: it sits inside one of them, or one sits inside it. */
export type Nesting = { kind: "inside" | "contains"; root: string };

/** Projects don't nest (a file would belong to two). Null when `candidate` can be added. */
export function nestingConflict(roots: readonly string[], candidate: string): Nesting | null {
  for (const root of roots) {
    if (root === candidate) continue;
    if (isInside(root, candidate)) return { kind: "inside", root };
    if (isInside(candidate, root)) return { kind: "contains", root };
  }
  return null;
}

/** The colours that tell projects apart (tree swatch, tab dot), by position in the tree. */
const PROJECT_COLORS = ["var(--syn-math)", "var(--syn-command)", "var(--syn-env)", "var(--syn-brace)", "var(--rose)"];

export function projectColor(index: number): string {
  return PROJECT_COLORS[((index % PROJECT_COLORS.length) + PROJECT_COLORS.length) % PROJECT_COLORS.length];
}

/** The folder holding a loose file, home shortened: `/Users/me/Desktop/x.tex` → `~/Desktop`. */
export function folderHint(path: string): string {
  const dir = path.slice(0, path.lastIndexOf("/")) || "/";
  return dir.replace(/^\/Users\/[^/]+/, "~");
}

/** A project folder as the session remembers it. */
export type SessionProject = { root: string; collapsed: boolean };

/** What's restored on launch: the window's project folders and the saved files that were open. */
export type Session = {
  version: 2;
  projects: SessionProject[];
  tabs: string[];
  active: string | null;
};

const strings = (list: unknown[]): string[] => list.filter((item): item is string => typeof item === "string");

/**
 * Read a session from untrusted JSON (a file on disk); null when it isn't one. Version 1
 * (one `project` per window, before several projects shared a window) reads as a window
 * with that one project.
 */
export function parseSession(raw: unknown): Session | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.tabs)) return null;
  const active = typeof obj.active === "string" ? obj.active : null;
  if (obj.version === 1) {
    const projects = typeof obj.project === "string" ? [{ root: obj.project, collapsed: false }] : [];
    return { version: 2, projects, tabs: strings(obj.tabs), active };
  }
  if (obj.version !== 2 || !Array.isArray(obj.projects)) return null;
  const projects: SessionProject[] = [];
  for (const item of obj.projects) {
    if (typeof item !== "object" || item === null) continue;
    const { root, collapsed } = item as Record<string, unknown>;
    if (typeof root === "string" && !projects.some((p) => p.root === root)) projects.push({ root, collapsed: collapsed === true });
  }
  return { version: 2, projects, tabs: strings(obj.tabs), active };
}
