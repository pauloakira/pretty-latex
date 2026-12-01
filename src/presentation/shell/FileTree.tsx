import { useEffect, useState, type MouseEvent } from "react";
import { basename, folderHint, projectColor, type OpenProject, type ProjectEntry } from "../../domain/project";

/** What a project's root row shows on its right: unsaved files, git changes, last build. */
export type ProjectStatus = { unsaved: number; changes: number | null; build: "ok" | "failed" | "building" | null };

/** An open file that belongs to no project, listed under "Other". */
export type LooseFile = { path: string; title: string; dirty: boolean };

export type ProjectAction = "build" | "git" | "newWindow" | "reveal" | "remove";

type Props = {
  projects: OpenProject[];
  /** The project holding the active tab: its root row is tinted. */
  activeRoot: string | null;
  activePath: string | null;
  dirtyPaths: ReadonlySet<string>;
  status: (root: string) => ProjectStatus;
  /** Whether the project has a main.tex to build from its menu. */
  canBuild: (root: string) => boolean;
  loose: LooseFile[];
  notice: { title: string; detail: string } | null;
  onOpen: (path: string) => void;
  onToggleProject: (root: string) => void;
  onAddProject: () => void;
  onAction: (root: string, action: ProjectAction) => void;
  onDismissNotice: () => void;
};

/** The open context menu: a project's, or (root null) the tree's own. */
type Menu = { root: string | null; x: number; y: number };

/**
 * The window's projects (designs B4, B5): each root folds like a folder and shows its
 * status; loose files sit under "Other". Right-click a root for build, git, Finder and
 * remove, or anywhere else in the tree to add a project. Folders inside a project start
 * expanded; click to fold.
 */
export function FileTree({
  projects,
  activeRoot,
  activePath,
  dirtyPaths,
  status,
  canBuild,
  loose,
  notice,
  onOpen,
  onToggleProject,
  onAddProject,
  onAction,
  onDismissNotice,
}: Props) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<Menu | null>(null);

  // Any click or Esc elsewhere closes the menu.
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [menu]);

  const toggle = (path: string) =>
    setFolded((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const renderEntries = (entries: ProjectEntry[], depth: number) => (
    <ul className="tree-list" role="group">
      {entries.map((entry) => {
        const open = entry.isDir && !folded.has(entry.path);
        return (
          <li key={entry.path} role="treeitem" aria-expanded={entry.isDir ? open : undefined}>
            <button
              type="button"
              className={entry.path === activePath ? "tree-row tree-row-active" : "tree-row"}
              style={{ paddingLeft: 6 + depth * 14 }}
              title={entry.path}
              onClick={() => (entry.isDir ? toggle(entry.path) : onOpen(entry.path))}
            >
              <span className="tree-glyph" aria-hidden>
                {entry.isDir ? (open ? "▾" : "▸") : ""}
              </span>
              <span className="tree-name">{entry.name}</span>
              {dirtyPaths.has(entry.path) && <span className="tab-dirty" aria-label="unsaved" />}
            </button>
            {open && renderEntries(entry.children, depth + 1)}
          </li>
        );
      })}
    </ul>
  );

  const openMenu = (root: string | null) => (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const panel = (event.currentTarget as HTMLElement).closest(".tree-panel")?.getBoundingClientRect();
    setMenu({ root, x: event.clientX - (panel?.left ?? 0), y: event.clientY - (panel?.top ?? 0) });
  };

  const renderProject = (project: OpenProject, index: number) => {
    const name = basename(project.root);
    if (project.missing) {
      return (
        <li key={project.root} role="treeitem" className="tree-project">
          <button
            type="button"
            className="tree-row tree-root tree-root-missing"
            title={`${project.root} — folder not found`}
            onContextMenu={openMenu(project.root)}
          >
            <span className="tree-glyph" aria-hidden>
              ▸
            </span>
            <span className="tree-swatch tree-swatch-empty" aria-hidden />
            <span className="tree-name">
              {name} <span className="tree-missing">— folder not found</span>
            </span>
          </button>
        </li>
      );
    }
    const { unsaved, changes, build } = status(project.root);
    const open = !project.collapsed;
    return (
      <li key={project.root} role="treeitem" aria-expanded={open} className="tree-project">
        <button
          type="button"
          className={`tree-row tree-root${project.root === activeRoot ? " tree-root-active" : ""}`}
          title={project.root}
          onClick={() => onToggleProject(project.root)}
          onContextMenu={openMenu(project.root)}
        >
          <span className="tree-glyph" aria-hidden>
            {open ? "▾" : "▸"}
          </span>
          <span className="tree-swatch" style={{ background: projectColor(index) }} aria-hidden />
          <span className="tree-name">{name}</span>
          <span className="tree-status">
            {unsaved > 0 && (
              <span className="tree-unsaved" aria-label={`${unsaved} unsaved`}>
                ●{unsaved}
              </span>
            )}
            {!!changes && <span className="tree-changes" aria-label={`${changes} git changes`}>±{changes}</span>}
            {build === "ok" && (
              <span className="tree-build-ok" aria-label="last build passed">
                ✓
              </span>
            )}
            {build === "failed" && (
              <span className="tree-build-failed" aria-label="last build failed">
                ✗
              </span>
            )}
          </span>
        </button>
        {open &&
          (project.entries.length === 0 ? (
            <p className="pane-empty tree-project-empty">No .tex files in this folder.</p>
          ) : (
            renderEntries(project.entries, 1)
          ))}
      </li>
    );
  };

  const menuProject = menu ? projects.find((p) => p.root === menu.root) : undefined;
  const menuStatus = menuProject && !menuProject.missing ? status(menuProject.root) : null;
  const act = (action: ProjectAction) => {
    if (menu?.root) onAction(menu.root, action);
    setMenu(null);
  };
  const addFromMenu = () => {
    setMenu(null);
    onAddProject();
  };
  const addItem = (
    <button type="button" role="menuitem" className="tree-menu-add" onClick={addFromMenu}>
      Add project folder…
      <span className="tree-menu-hint">⇧⌘O</span>
    </button>
  );

  return (
    <div className="tree-body" onContextMenu={openMenu(null)}>
      <div className="tree-header">
        <p className="pane-caption">PROJECTS{projects.length > 0 ? ` · ${projects.length}` : ""}</p>
        <button type="button" className="tree-add" aria-label="Add project folder" title="Add project folder… (⇧⌘O)" onClick={onAddProject}>
          +
        </button>
      </div>

      {projects.length === 0 && loose.length === 0 && (
        <p className="pane-empty">
          No folder open. <code>⇧⌘O</code> adds one.
        </p>
      )}

      {projects.length > 0 && (
        <ul className="tree-list" role="tree" aria-label="Projects">
          {projects.map(renderProject)}
        </ul>
      )}

      {loose.length > 0 && (
        <section className="tree-other" aria-label="Other files">
          <p className="pane-caption tree-other-caption">OTHER</p>
          <ul className="tree-list">
            {loose.map((file) => (
              <li key={file.path}>
                <button
                  type="button"
                  className={file.path === activePath ? "tree-row tree-row-active" : "tree-row"}
                  style={{ paddingLeft: 6 }}
                  title={file.path}
                  onClick={() => onOpen(file.path)}
                >
                  <span className="tree-glyph" aria-hidden />
                  <span className="tree-name">{file.title}</span>
                  {file.dirty && <span className="tab-dirty" aria-label="unsaved" />}
                  <span className="tree-hint">{folderHint(file.path)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {notice && (
        <div className="tree-notice" role="alert" onClick={onDismissNotice}>
          <p className="tree-notice-title">{notice.title}</p>
          <p className="tree-notice-detail">{notice.detail}</p>
        </div>
      )}

      {projects.length > 1 && (
        <p className="tree-legend" aria-hidden>
          <span className="tree-unsaved">●n</span> unsaved <span className="tree-changes">±n</span> git{" "}
          <span className="tree-legend-faint">✓ ✗ last build</span>
        </p>
      )}

      {menu && menuProject && (
        <div
          className="tree-menu"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <p className="tree-menu-title">{basename(menuProject.root)}</p>
          {!menuProject.missing && (
            <>
              <button type="button" role="menuitem" disabled={!canBuild(menuProject.root)} onClick={() => act("build")}>
                Build main.tex
                {menuStatus?.build === "failed" && <span className="tree-menu-failed">✗ failed</span>}
              </button>
              <button type="button" role="menuitem" onClick={() => act("git")}>
                Git changes…
                <span className="tree-menu-hint">
                  {menuStatus?.changes ? `±${menuStatus.changes} ` : ""}⇧⌘G
                </span>
              </button>
              <button type="button" role="menuitem" onClick={() => act("newWindow")}>
                Move to new window
              </button>
              <button type="button" role="menuitem" onClick={() => act("reveal")}>
                Reveal in Finder
              </button>
            </>
          )}
          {addItem}
          <hr />
          <button type="button" role="menuitem" className="tree-menu-remove" onClick={() => act("remove")}>
            Remove from window
            <span className="tree-menu-note">files stay on disk · asks if unsaved</span>
          </button>
        </div>
      )}

      {menu && menu.root === null && (
        <div
          className="tree-menu"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          {addItem}
        </div>
      )}
    </div>
  );
}
