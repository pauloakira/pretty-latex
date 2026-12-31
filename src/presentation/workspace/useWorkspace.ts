import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { activeDoc, documentsReducer, isDirty, noDocuments, type Documents } from "../../application/documents";
import { SAMPLE_DOCUMENT } from "../../application/sampleDocument";
import type { DiskChange, Files } from "../../domain/files";
import {
  basename,
  nestingConflict,
  ownerOf,
  type OpenProject,
  type Session,
} from "../../domain/project";

export type Notice = { text: string; tone: "info" | "error" };
/** A short message pinned to the bottom of the tree, e.g. why a folder couldn't be added. */
export type TreeNotice = { title: string; detail: string };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Open documents, the window's project folders and the session, plus the file commands
 * behind the shortcuts. Restores the last projects and tabs on mount, and saves the
 * session whenever they change. `onSaved` runs after every successful write (it starts a
 * build).
 */
export function useWorkspace(files: Files, onSaved?: (path: string, text: string) => void) {
  const [documents, dispatch] = useReducer(documentsReducer, noDocuments);
  const [projects, setProjects] = useState<OpenProject[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [treeNotice, setTreeNotice] = useState<TreeNotice | null>(null);
  const [restored, setRestored] = useState(false);

  // Async commands read the latest state through refs, not stale closures.
  const docsRef = useRef<Documents>(documents);
  docsRef.current = documents;
  const projectsRef = useRef<OpenProject[]>(projects);
  projectsRef.current = projects;
  /** Roots of the projects that are there (not missing), for picking a file's owner. */
  const presentRoots = () => projectsRef.current.filter((p) => !p.missing).map((p) => p.root);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  // "saved …" is a passing note; errors stay until the next success.
  useEffect(() => {
    if (notice?.tone !== "info") return;
    const timer = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!treeNotice) return;
    const timer = setTimeout(() => setTreeNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [treeNotice]);

  const fail = useCallback((error: unknown) => setNotice({ text: message(error), tone: "error" }), []);

  const openPath = useCallback(
    async (path: string) => {
      try {
        dispatch({ type: "open", path, text: await files.readText(path) });
        setNotice(null);
      } catch (error) {
        fail(error);
      }
    },
    [files, fail],
  );

  /**
   * Lists `root` again into its project, or marks it missing when the folder is gone.
   * With `keepIfSame`, an unchanged listing keeps the old one, so nothing downstream
   * (the completion index) redoes its work.
   */
  const refreshProject = useCallback(
    async (root: string, keepIfSame = false) => {
      let entries: OpenProject["entries"] | null = null;
      try {
        entries = await files.listProject(root);
      } catch {
        // Gone or unreadable: the tree says so, and nothing in it opens.
      }
      setProjects((current) =>
        current.map((p) => {
          if (p.root !== root) return p;
          if (!entries) return p.missing ? p : { ...p, missing: true };
          if (keepIfSame && !p.missing && JSON.stringify(p.entries) === JSON.stringify(entries)) return p;
          return { ...p, entries, missing: false };
        }),
      );
    },
    [files],
  );

  /**
   * Reads open files again after an outside change and lets each tab decide (reload,
   * conflict, missing: `reconcile`). Only reads; never writes and never builds.
   */
  const recheck = useCallback(
    async (change: DiskChange, keepTreeIfSame = false) => {
      const touched = (path: string) =>
        change.everything || change.paths.some((p) => p === path || path.startsWith(`${p}/`));
      const roots = presentRoots().filter((root) => change.everything || change.paths.some((p) => p === root || p.startsWith(`${root}/`)));
      const paths = [...new Set(docsRef.current.docs.flatMap((doc) => (doc.path && touched(doc.path) ? [doc.path] : [])))];
      await Promise.all([
        ...paths.map(async (path) => {
          const text = await files.readIfExists(path).catch(() => undefined);
          // Unreadable for another reason (permissions): leave the tab as it is.
          if (text !== undefined) dispatch({ type: "disk", path, text });
        }),
        ...roots.map((root) => refreshProject(root, keepTreeIfSame)),
      ]);
    },
    // presentRoots reads refs only.
    [files, refreshProject],
  );

  // Restore the last session, then pick up files the OS asked us to open.
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    (async () => {
      let session: Session | null = null;
      try {
        session = await files.loadSession();
      } catch {
        // An unreadable session is the same as none.
      }
      if (cancelled) return;
      if (session) {
        const restoredProjects: OpenProject[] = [];
        const missing: string[] = [];
        for (const { root, collapsed } of session.projects) {
          try {
            restoredProjects.push({ root, collapsed, entries: await files.listProject(root), missing: false });
          } catch {
            // Kept in the tree and the session: the user decides whether to remove it.
            restoredProjects.push({ root, collapsed, entries: [], missing: true });
            missing.push(basename(root));
          }
        }
        if (cancelled) return;
        setProjects(restoredProjects);
        if (missing.length > 0) {
          const what = missing.length === 1 ? `${missing[0]}: folder not found` : `${missing.join(", ")}: folders not found`;
          setNotice({ text: what, tone: "error" });
        }
        for (const path of session.tabs) {
          try {
            const text = await files.readText(path);
            if (cancelled) return;
            dispatch({ type: "open", path, text });
          } catch {
            // Moved or deleted since last time: just don't reopen it.
          }
        }
        if (session.active) dispatch({ type: "activatePath", path: session.active });
      } else {
        // First launch: something to look at instead of an empty window.
        dispatch({ type: "new", text: SAMPLE_DOCUMENT });
      }
      const pending = await files.takePendingFiles().catch(() => []);
      for (const path of pending) await openPath(path);
      if (cancelled) return;
      setRestored(true);
      const stop = await files.onOpenRequest((paths) => paths.forEach((path) => void openPath(path)));
      if (cancelled) stop();
      else unlisten = stop;
    })();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [files, openPath]);

  // Tell the app which folders this window has: its title, and where Finder opens go.
  const rootsKey = JSON.stringify(projects.filter((p) => !p.missing).map((p) => p.root));
  useEffect(() => {
    files.setWindowProjects(JSON.parse(rootsKey) as string[]).catch(() => undefined);
  }, [files, rootsKey]);

  // Watch the projects and the open files outside them for changes other programs make.
  const looseKey = JSON.stringify(
    documents.docs.flatMap((doc) =>
      doc.path && !ownerOf(JSON.parse(rootsKey) as string[], doc.path) ? [doc.path] : [],
    ),
  );
  useEffect(() => {
    files.watch(JSON.parse(rootsKey) as string[], JSON.parse(looseKey) as string[]).catch(() => undefined);
  }, [files, rootsKey, looseKey]);

  // A burst of outside changes, and coming back to the window (a safety net for what the
  // watcher missed: only the open files and an unchanged tree are cheap to check).
  useEffect(() => {
    let cancelled = false;
    const stops: (() => void)[] = [];
    const keep = (stop: () => void) => (cancelled ? stop() : stops.push(stop));
    files
      .onDiskChange((change) => void recheck(change))
      .then(keep)
      .catch(() => undefined);
    files
      .onFocus(() => void recheck({ paths: [], everything: true }, true))
      .then(keep)
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stops.forEach((stop) => stop());
    };
  }, [files, recheck]);

  // Dropping a folder on the window adds it as a project; dropping a file opens it.
  const addProjectRef = useRef<(root: string) => Promise<boolean>>(async () => false);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    files
      .onDrop((paths) => {
        void (async () => {
          for (const path of paths) {
            const folder = await files.isFolder(path).catch(() => null);
            if (folder === true) await addProjectRef.current(path);
            else if (folder === false) await openPath(path);
          }
        })();
      })
      .then((unlisten) => (cancelled ? unlisten() : (stop = unlisten)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [files, openPath]);

  /** Closes this window; the close-requested handler asks about unsaved files. */
  const closeWindow = useCallback(async () => {
    await files.closeWindow().catch(fail);
  }, [files, fail]);

  // Save the session when the projects (or their folding), the saved tabs or the active one change.
  const tabPaths = documents.docs.flatMap((doc) => (doc.path ? [doc.path] : []));
  const activePath = activeDoc(documents)?.path ?? null;
  const sessionKey = JSON.stringify([projects.map((p) => ({ root: p.root, collapsed: p.collapsed })), tabPaths, activePath]);
  useEffect(() => {
    if (!restored) return;
    const [saved, tabs, active] = JSON.parse(sessionKey) as [Session["projects"], string[], string | null];
    files.saveSession({ version: 2, projects: saved, tabs, active }).catch(() => undefined);
  }, [files, restored, sessionKey]);

  /** The project folder new files and dialogs start in: the active file's, else the first. */
  const homeFolder = () => {
    const path = activeDoc(docsRef.current)?.path;
    return (path ? ownerOf(presentRoots(), path) : null) ?? presentRoots()[0];
  };

  const openFile = useCallback(async () => {
    const path = await files.pickFile(homeFolder()).catch(fail);
    if (path) await openPath(path);
    // homeFolder reads refs only.
  }, [files, fail, openPath]);

  /**
   * Adds `root` to this window's projects. Already here: unfolds it. Open in another
   * window: brings that window forward. Inside an open project, or holding one: refused,
   * with the reason under the tree. Resolves true when the folder is in this window's tree.
   */
  const addProject = useCallback(
    async (root: string) => {
      const here = projectsRef.current.find((p) => p.root === root);
      if (here) {
        if (here.collapsed) setProjects((current) => current.map((p) => (p.root === root ? { ...p, collapsed: false } : p)));
        if (here.missing) await refreshProject(root);
        return true;
      }
      const conflict = nestingConflict(
        projectsRef.current.map((p) => p.root),
        root,
      );
      if (conflict) {
        const other = basename(conflict.root);
        setTreeNotice({
          title: `Can't add ${basename(root)}/`,
          detail:
            conflict.kind === "inside"
              ? `It's inside ${other}, which is already open.`
              : `It holds ${other}, which is already open. Remove ${other} first.`,
        });
        return false;
      }
      if (await files.focusProjectWindow(root).catch(() => false)) return false;
      try {
        const entries = await files.listProject(root);
        setProjects((current) =>
          current.some((p) => p.root === root) ? current : [...current, { root, entries, collapsed: false, missing: false }],
        );
        setNotice(null);
        setTreeNotice(null);
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },
    [files, fail, refreshProject],
  );
  addProjectRef.current = addProject;

  /** ⇧⌘O: pick a folder and add it. Resolves true when it's in this window's tree. */
  const openFolder = useCallback(async () => {
    const root = await files.pickFolder().catch(fail);
    return root ? addProject(root) : false;
  }, [files, fail, addProject]);

  const toggleProject = useCallback((root: string) => {
    setProjects((current) => current.map((p) => (p.root === root ? { ...p, collapsed: !p.collapsed } : p)));
  }, []);

  const write = useCallback(
    async (key: string, path: string): Promise<boolean> => {
      const doc = docsRef.current.docs.find((d) => d.key === key);
      if (!doc) return false;
      const text = doc.text;
      try {
        // Saving in place over a file another program changed since we read it: ask.
        if (doc.path === path) {
          const disk = await files.readIfExists(path);
          if (disk !== null && disk !== doc.savedText && disk !== text) {
            if (!(await files.confirmOverwrite(doc.title).catch(() => false))) {
              dispatch({ type: "disk", path, text: disk });
              setNotice({ text: `not saved: ${doc.title} changed on disk`, tone: "error" });
              return false;
            }
          }
        }
        await files.writeText(path, text);
        dispatch({ type: "saved", key, path, text });
        onSavedRef.current?.(path, text);
        setNotice({ text: `saved ${doc.path === path ? doc.title : path}`, tone: "info" });
        const root = ownerOf(presentRoots(), path);
        if (root && doc.path !== path) await refreshProject(root);
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },
    // presentRoots reads refs only.
    [files, fail, refreshProject],
  );

  const saveAs = useCallback(async () => {
    const doc = activeDoc(docsRef.current);
    if (!doc) return;
    const dir = doc.path ? doc.path.slice(0, doc.path.lastIndexOf("/")) : homeFolder();
    const path = await files.pickSavePath(dir ? `${dir}/${doc.title}` : doc.title).catch(fail);
    if (path) await write(doc.key, path);
  }, [files, fail, write]);

  const save = useCallback(async () => {
    const doc = activeDoc(docsRef.current);
    if (!doc) return;
    if (doc.path) await write(doc.key, doc.path);
    else await saveAs();
  }, [saveAs, write]);

  const close = useCallback(
    async (key: string) => {
      const doc = docsRef.current.docs.find((d) => d.key === key);
      if (!doc) return;
      if (isDirty(doc) && !(await files.confirmDiscard(doc.title).catch(() => false))) return;
      dispatch({ type: "close", key });
    },
    [files],
  );

  /** Saves every unsaved file (or those `which` picks), asking where for new ones. False when one wasn't saved. */
  const saveAllUnsaved = useCallback(async (which: (doc: Documents["docs"][number]) => boolean = () => true) => {
    for (const doc of docsRef.current.docs.filter((d) => isDirty(d) && which(d))) {
      let path = doc.path;
      if (!path) {
        dispatch({ type: "activate", key: doc.key });
        const dir = homeFolder();
        path = await files.pickSavePath(dir ? `${dir}/${doc.title}` : doc.title).catch(() => null);
        if (!path) return false;
      }
      if (!(await write(doc.key, path))) return false;
    }
    return true;
  }, [files, write]);

  /** Before closing or quitting: true when nothing unsaved is left to lose. */
  const settleUnsaved = useCallback(
    async (quitting: boolean) => {
      const unsaved = docsRef.current.docs.filter(isDirty);
      if (unsaved.length === 0) return true;
      const titles = unsaved.map((doc) => doc.title);
      const answer = await files.askUnsaved(titles, quitting).catch(() => "cancel" as const);
      if (answer === "save") return saveAllUnsaved();
      return answer === "discard";
    },
    [files, saveAllUnsaved],
  );

  /**
   * Takes `root` out of this window: its open files close (asking first about unsaved
   * ones), the files stay on disk. Resolves false when the user cancelled.
   */
  const removeProject = useCallback(
    async (root: string) => {
      const roots = projectsRef.current.map((p) => p.root);
      const inside = (doc: Documents["docs"][number]) => !!doc.path && ownerOf(roots, doc.path) === root;
      const unsaved = docsRef.current.docs.filter((doc) => isDirty(doc) && inside(doc));
      if (unsaved.length > 0) {
        const answer = await files.askUnsaved(
          unsaved.map((doc) => doc.title),
          false,
        ).catch(() => "cancel" as const);
        if (answer === "cancel") return false;
        if (answer === "save" && !(await saveAllUnsaved(inside))) return false;
      }
      for (const doc of docsRef.current.docs.filter(inside)) dispatch({ type: "close", key: doc.key });
      setProjects((current) => current.filter((p) => p.root !== root));
      return true;
    },
    [files, saveAllUnsaved],
  );
  const settleRef = useRef(settleUnsaved);
  settleRef.current = settleUnsaved;

  // Closing this window (red button, ⇧⌘W) and quitting (⌘Q) ask about unsaved files.
  useEffect(() => {
    let cancelled = false;
    const stops: (() => void)[] = [];
    const keep = (stop: () => void) => (cancelled ? stop() : stops.push(stop));
    files
      .onCloseRequested(() => settleRef.current(false))
      .then(keep)
      .catch(() => undefined);
    files
      .onQuitRequested(() => void settleRef.current(true).then((ready) => (ready ? files.continueQuit() : undefined)))
      .then(keep)
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stops.forEach((stop) => stop());
    };
  }, [files]);

  // ⌘Q asks only the windows that have something unsaved.
  const unsavedCount = documents.docs.filter(isDirty).length;
  useEffect(() => {
    files.setUnsavedCount(unsavedCount).catch(() => undefined);
  }, [files, unsavedCount]);

  const dirtyPaths = useMemo(
    () => new Set(documents.docs.flatMap((doc) => (doc.path && isDirty(doc) ? [doc.path] : []))),
    [documents.docs],
  );

  return {
    documents,
    active: activeDoc(documents),
    projects,
    notice,
    treeNotice,
    dismissTreeNotice: () => setTreeNotice(null),
    /** True once the last session is back (and on first launch, right away). */
    restored,
    dirtyPaths,
    dispatch,
    openPath,
    openFile,
    openFolder,
    addProject,
    removeProject,
    toggleProject,
    refreshProject,
    save,
    saveAs,
    close,
    closeWindow,
  };
}
