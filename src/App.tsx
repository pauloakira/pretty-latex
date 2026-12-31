import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { lazyPdfJs } from "./infrastructure/pdf/lazyPdfJs";
import { tauriGit } from "./infrastructure/git/tauriGit";
import { tauriSyncTex } from "./infrastructure/synctex/tauriSyncTex";
import type { PdfSpot, SyncTex } from "./domain/synctex";
import { unsavedInRepo, type Git } from "./domain/git";
import { GitPanel } from "./presentation/shell/GitPanel";
import { useGit, useGitCounts } from "./presentation/workspace/useGit";
import type { PdfDisplayFactory } from "./presentation/pdf/PdfDisplay";
import { PdfPane } from "./presentation/pdf/PdfPane";
import { shortcutToFileCommand, type FileCommand } from "./application/fileShortcuts";
import { initialLayout, layoutReducer, shortcutToLayoutAction } from "./application/layout";
import { isDirty } from "./application/documents";
import { describe, mainFileFor, type Builder } from "./domain/build";
import type { Files } from "./domain/files";
import { basename, folderHint, ownerOf, projectColor, relativeTo, type OpenProject } from "./domain/project";
import type { Tab } from "./domain/tabs";
import { tauriBuilder } from "./infrastructure/build/tauriBuilder";
import { tauriFiles } from "./infrastructure/files/tauriFiles";
import { DiskNotice } from "./presentation/editor/DiskNotice";
import { Editor } from "./presentation/editor/Editor";
import { FileTree, type LooseFile, type ProjectAction, type ProjectStatus } from "./presentation/shell/FileTree";
import { StatusLine } from "./presentation/shell/StatusLine";
import { TitleBar } from "./presentation/shell/TitleBar";
import { Workspace } from "./presentation/shell/Workspace";
import { IDLE_BUILD, useBuild } from "./presentation/workspace/useBuild";
import { useCompletionIndex } from "./presentation/workspace/useCompletionIndex";
import { useWorkspace } from "./presentation/workspace/useWorkspace";

type Props = {
  /** The file system and dialogs; tests pass an in-memory one. */
  files?: Files;
  /** Runs latexmk; tests pass a scripted one. */
  builder?: Builder;
  /** Draws the PDF; tests pass a fake (jsdom can't run pdf.js). */
  createPdfDisplay?: PdfDisplayFactory;
  /** Commit and push; tests pass a scripted one. */
  git?: Git;
  /** Jumps between source and PDF; tests pass a scripted one. */
  syncTex?: SyncTex;
};

/** The glass window (design B): title bar with tabs, file tree, editor, PDF, status line. */
export default function App({
  files = tauriFiles,
  builder = tauriBuilder,
  createPdfDisplay = lazyPdfJs,
  git = tauriGit,
  syncTex = tauriSyncTex,
}: Props) {
  const [layout, dispatchLayout] = useReducer(layoutReducer, initialLayout);
  const build = useBuild(builder);
  // Read at save time, so the latest projects decide the main file.
  const projectsRef = useRef<OpenProject[]>([]);
  const gitRefresh = useRef<() => Promise<void>>(async () => undefined);
  /** Builds the project holding `path` (only that one, decision 3 of the multi-root design). */
  const buildFor = (path: string, text: string) => {
    const target = buildTarget(projectsRef.current, path, text);
    if (target) build.request(target.scope, target.main);
  };
  const workspace = useWorkspace(files, (path, text) => {
    buildFor(path, text);
    void gitRefresh.current();
  });
  const { documents, active, projects, dispatch } = workspace;
  projectsRef.current = projects;
  const completionIndex = useCompletionIndex(files, projects, documents.docs, active);
  const roots = useMemo(() => projects.filter((p) => !p.missing).map((p) => p.root), [projects]);
  const several = projects.length > 1;
  const colorOf = (root: string | null) => {
    const index = root ? projects.findIndex((p) => p.root === root) : -1;
    return index >= 0 ? projectColor(index) : undefined;
  };

  // The active tab's project decides the build badge, the PDF, SyncTeX and git.
  const activeRoot = active?.path ? ownerOf(roots, active.path) : null;
  const activeScope = active?.path ? (buildTarget(projects, active.path, active.text)?.scope ?? null) : null;
  // An untitled tab keeps showing the last project's PDF rather than an empty pane.
  const [lastScope, setLastScope] = useState<string | null>(null);
  useEffect(() => {
    if (activeScope) setLastScope(activeScope);
  }, [activeScope]);
  const shownScope = activeScope ?? lastScope;
  const shown = (shownScope && build.builds[shownScope]) || IDLE_BUILD;
  const shownRoot = shownScope && roots.includes(shownScope) ? shownScope : null;

  // One git panel per project: the one chosen from a root's menu, else the active tab's.
  const [gitChosen, setGitChosen] = useState<string | null>(null);
  useEffect(() => setGitChosen(null), [activeRoot]);
  const gitFolder =
    (gitChosen && roots.includes(gitChosen) ? gitChosen : null) ??
    activeRoot ??
    (active?.path ? active.path.slice(0, active.path.lastIndexOf("/")) : (roots[0] ?? null));
  const repo = useGit(git, gitFolder);
  const gitCounts = useGitCounts(git, roots);
  gitRefresh.current = async () => {
    await Promise.all([repo.refresh(), gitCounts.refresh()]);
  };
  const showingGit = layout.treeOpen && layout.sidePanel === "git";
  // ── SyncTeX ────────────────────────────────────────────────────────────────────
  const [cursorLine, setCursorLine] = useState<number | null>(null);
  const [pdfReveal, setPdfReveal] = useState<{ spot: PdfSpot; nonce: number } | null>(null);
  const [sourceReveal, setSourceReveal] = useState<{ path: string; line: number; nonce: number } | null>(null);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const nonce = useRef(0);
  useEffect(() => {
    if (!syncNote) return;
    const timer = setTimeout(() => setSyncNote(null), 2500);
    return () => clearTimeout(timer);
  }, [syncNote]);

  /** ⌘↵ in the editor: show where this line is in the PDF. */
  const syncToPdf = async (line: number) => {
    const path = active?.path;
    if (!shown.pdf || !path) {
      setSyncNote(path ? "build first (⌘S) to jump to the PDF" : "save the file first to jump to the PDF");
      return;
    }
    try {
      const spot = await syncTex.forward(shown.pdf, path, line);
      if (!spot) {
        setSyncNote(`line ${line} isn't in the PDF`);
        return;
      }
      if (!layout.pdfOpen) dispatchLayout({ type: "togglePdf" });
      setPdfReveal({ spot, nonce: ++nonce.current });
    } catch (error) {
      setSyncNote(error instanceof Error ? error.message : String(error));
    }
  };

  /** ⌘-click in the PDF: open the source line behind it. */
  const syncToSource = async (page: number, x: number, y: number) => {
    if (!shown.pdf) return;
    try {
      const spot = await syncTex.inverse(shown.pdf, page, x, y);
      if (!spot) {
        setSyncNote("no source line there");
        return;
      }
      dispatchLayout({ type: "leaveExpandedPdf" });
      await workspace.openPath(spot.file);
      setSourceReveal({ path: spot.file, line: spot.line, nonce: ++nonce.current });
    } catch (error) {
      setSyncNote(error instanceof Error ? error.message : String(error));
    }
  };
  // Only once the jumped-to file is the active tab, so the line lands in the right document.
  const editorReveal = sourceReveal && active?.path === sourceReveal.path ? sourceReveal : null;

  const { refresh: refreshGit } = repo;
  useEffect(() => {
    if (showingGit) void refreshGit();
  }, [showingGit, refreshGit]);

  // Build once the last session is back, so its PDF shows without a save first.
  const builtOnLaunch = useRef(false);
  useEffect(() => {
    if (!workspace.restored || builtOnLaunch.current) return;
    builtOnLaunch.current = true;
    if (active?.path) buildFor(active.path, active.text);
    // buildFor reads the projects through a ref.
  }, [workspace.restored, active]);

  const activeDiagnostics = useMemo(
    () => (active?.path ? shown.diagnostics.filter((d) => d.file === active.path) : []),
    [active?.path, shown.diagnostics],
  );
  const firstError = shown.diagnostics.find((d) => d.severity === "error");
  const buildNotice =
    shown.status.kind === "unavailable"
      ? { text: shown.status.message, tone: "error" as const }
      : shown.status.kind === "failed" && firstError
        ? { text: describe(firstError, shownRoot), tone: "error" as const }
        : null;

  // A tab names its project only when another tab has the same title.
  const titleCounts = new Map<string, number>();
  for (const doc of documents.docs) titleCounts.set(doc.title, (titleCounts.get(doc.title) ?? 0) + 1);
  const tabs: Tab[] = documents.docs.map((doc) => {
    const root = doc.path ? ownerOf(roots, doc.path) : null;
    const shared = (titleCounts.get(doc.title) ?? 0) > 1 && doc.path;
    return {
      id: doc.key,
      title: doc.title,
      dirty: isDirty(doc),
      disk: doc.missing ? "missing" : doc.conflict !== null ? "conflict" : undefined,
      path: doc.path,
      color: several ? colorOf(root) : undefined,
      hint: shared ? (root ? basename(root) : folderHint(doc.path ?? "")) : undefined,
    };
  });

  // ── The tree's projects: status per root, loose files, the root menu ──────────
  const projectStatus = (root: string): ProjectStatus => {
    const unsaved = documents.docs.filter((doc) => isDirty(doc) && doc.path && ownerOf(roots, doc.path) === root).length;
    const kind = build.builds[root]?.status.kind;
    return {
      unsaved,
      changes: gitCounts.counts[root] ?? null,
      build: kind === "ok" ? "ok" : kind === "failed" || kind === "unavailable" ? "failed" : kind === "building" ? "building" : null,
    };
  };
  const mainOf = (root: string) =>
    projects.find((p) => p.root === root)?.entries.find((e) => !e.isDir && e.name === "main.tex")?.path ?? null;
  const loose: LooseFile[] = documents.docs.flatMap((doc) =>
    doc.path && !ownerOf(roots, doc.path) ? [{ path: doc.path, title: doc.title, dirty: isDirty(doc) }] : [],
  );
  const onProjectAction = async (root: string, action: ProjectAction) => {
    switch (action) {
      case "build": {
        const main = mainOf(root);
        if (main) build.request(root, main);
        return;
      }
      case "git":
        setGitChosen(root);
        return dispatchLayout({ type: "showPanel", panel: "git" });
      case "newWindow":
        if (await workspace.removeProject(root)) await files.openWindow(root).catch(() => undefined);
        return;
      case "reveal":
        return files.revealInFinder(root).catch(() => undefined);
      case "remove":
        await workspace.removeProject(root);
        return;
    }
  };
  const openKeys = useMemo(() => documents.docs.map((doc) => doc.key), [documents.docs]);
  const reloads = useMemo(
    () => documents.docs.map((doc) => ({ key: doc.key, text: doc.text, version: doc.version })),
    [documents.docs],
  );

  const run = async (command: FileCommand) => {
    switch (command) {
      case "newFile":
        return dispatch({ type: "new" });
      case "openFile":
        return workspace.openFile();
      case "openFolder":
        if (await workspace.openFolder()) dispatchLayout({ type: "showTree" });
        return;
      case "save":
        return workspace.save();
      case "saveAs":
        return workspace.saveAs();
      case "closeTab":
        return active ? workspace.close(active.key) : undefined;
      case "nextTab":
        return dispatch({ type: "cycle", delta: 1 });
      case "previousTab":
        return dispatch({ type: "cycle", delta: -1 });
      case "newWindow":
        return files.openWindow(null).catch(() => undefined);
      case "closeWindow":
        return workspace.closeWindow();
    }
  };
  // The listener is added once; it calls whatever `run` is current.
  const runRef = useRef(run);
  runRef.current = run;

  // Expanded, the hidden editor mustn't keep the keyboard: the PDF takes it (arrows and
  // space scroll), and the editor gets it back on the way out.
  const wasExpanded = useRef(false);
  useEffect(() => {
    if (layout.pdfExpanded === wasExpanded.current) return;
    wasExpanded.current = layout.pdfExpanded;
    const target = layout.pdfExpanded
      ? document.querySelector<HTMLElement>(".pdf-layer:not(.pdf-layer-loading)")
      : document.querySelector<HTMLElement>(".cm-content");
    if (target) target.focus();
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, [layout.pdfExpanded]);

  // Esc leaves the expanded PDF; the listener reads the layout through a ref.
  const expandedRef = useRef(layout.pdfExpanded);
  expandedRef.current = layout.pdfExpanded;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && expandedRef.current) {
        event.preventDefault();
        dispatchLayout({ type: "leaveExpandedPdf" });
        return;
      }
      const layoutAction = shortcutToLayoutAction(event);
      if (layoutAction) {
        event.preventDefault();
        dispatchLayout(layoutAction);
        return;
      }
      const command = shortcutToFileCommand(event);
      if (command) {
        // Also stops the webview's own ⌘W (close window) and ⌘N.
        event.preventDefault();
        void runRef.current(command);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="window">
      <TitleBar
        tabs={tabs}
        activeTabId={documents.activeKey}
        build={shown.status}
        buildProject={several && shownRoot ? basename(shownRoot) : null}
        treeOpen={layout.treeOpen}
        pdfOpen={layout.pdfOpen}
        onToggleTree={() => dispatchLayout({ type: "toggleTree" })}
        onTogglePdf={() => dispatchLayout({ type: "togglePdf" })}
        onSelectTab={(key) => dispatch({ type: "activate", key })}
        onCloseTab={(key) => void workspace.close(key)}
      />
      <Workspace
        treeOpen={layout.treeOpen}
        pdfOpen={layout.pdfOpen}
        pdfExpanded={layout.pdfExpanded}
        sidePanel={layout.sidePanel}
        onShowPanel={(panel, toggle) => dispatchLayout({ type: "showPanel", panel, toggle })}
        gitChanges={repo.status?.files.length ?? 0}
        git={
          repo.status && (
            <GitPanel
              status={repo.status}
              project={several && gitFolder && roots.includes(gitFolder) ? basename(gitFolder) : null}
              unsaved={unsavedInRepo(repo.status.root, workspace.dirtyPaths)}
              busy={repo.busy}
              result={repo.result}
              onCommit={repo.commit}
              onPush={() => void repo.push()}
              onRefresh={() => void repo.refresh()}
            />
          )
        }
        pdf={
          <PdfPane
            path={shown.pdf}
            version={shown.pdfVersion}
            project={several && shownRoot ? basename(shownRoot) : null}
            readBytes={files.readBytes}
            createDisplay={createPdfDisplay}
            onHide={() => dispatchLayout({ type: "togglePdf" })}
            expanded={layout.pdfExpanded}
            onToggleExpanded={() => dispatchLayout({ type: "toggleExpandPdf" })}
            onSyncClick={(page, x, y) => void syncToSource(page, x, y)}
            reveal={pdfReveal}
          />
        }
        tree={
          <FileTree
            projects={projects}
            activeRoot={activeRoot}
            activePath={active?.path ?? null}
            dirtyPaths={workspace.dirtyPaths}
            status={projectStatus}
            canBuild={(root) => mainOf(root) !== null}
            loose={loose}
            notice={workspace.treeNotice}
            onOpen={(path) => void workspace.openPath(path)}
            onToggleProject={workspace.toggleProject}
            onAddProject={() => void run("openFolder")}
            onAction={(root, action) => void onProjectAction(root, action)}
            onDismissNotice={workspace.dismissTreeNotice}
          />
        }
        source={
          active ? (
            <>
              {(active.missing || active.conflict !== null) && (
                <DiskNotice
                  title={active.title}
                  kind={active.missing ? "missing" : "conflict"}
                  onReload={() => dispatch({ type: "reload", key: active.key })}
                  onKeepMine={() => dispatch({ type: "keepMine", key: active.key })}
                />
              )}
              <Editor
                docKey={active.key}
                text={active.text}
                openKeys={openKeys}
                reloads={reloads}
                diagnostics={activeDiagnostics}
                reveal={editorReveal}
                onSyncToPdf={(line) => void syncToPdf(line)}
                onCursorLine={setCursorLine}
                onChange={(key, text) => dispatch({ type: "edit", key, text })}
                completionIndex={completionIndex}
              />
            </>
          ) : (
            <EmptySource />
          )
        }
      />
      <StatusLine
        pdfOpen={layout.pdfOpen}
        location={active ? (active.path ? locationOf(active.path, activeRoot, several) : active.title) : null}
        notice={noticeFor(workspace.notice, syncNote ? { text: syncNote, tone: "info" } : buildNotice)}
        line={active ? cursorLine : null}
        canSync={!!shown.pdf && !!active?.path}
      />
    </div>
  );
}

/**
 * What saving `path` builds, and under which scope its status and PDF are kept: the
 * project holding it, or for a loose file, its own main file.
 */
function buildTarget(projects: OpenProject[], path: string, text: string): { scope: string; main: string } | null {
  const root = ownerOf(
    projects.filter((p) => !p.missing).map((p) => p.root),
    path,
  );
  const main = mainFileFor(path, text, projects.find((p) => p.root === root) ?? null);
  if (!main) return null;
  return { scope: root ?? main, main };
}

/** The status line's file: relative to its project, led by the project's name when there are several. */
function locationOf(path: string, root: string | null, several: boolean): string {
  if (!root) return path;
  const relative = relativeTo(root, path);
  return several ? `${basename(root)} › ${relative}` : relative;
}

type Workspace = ReturnType<typeof useWorkspace>;
type Notice = Workspace["notice"];

/** A file error first, then a build problem, then a passing note like "saved main.tex". */
function noticeFor(file: Notice, build: Notice): Notice {
  if (file?.tone === "error") return file;
  return build ?? file;
}

/** What the middle column shows with no tabs open. */
function EmptySource() {
  return (
    <div className="source-empty">
      <p>
        <kbd>⌘O</kbd> open a file
      </p>
      <p>
        <kbd>⇧⌘O</kbd> open a folder
      </p>
      <p>
        <kbd>⌘N</kbd> new file
      </p>
      <p>
        <kbd>⇧⌘N</kbd> new window
      </p>
    </div>
  );
}
