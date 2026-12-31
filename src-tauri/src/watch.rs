//! Watching the disk for changes made by other programs (an agent, git, another editor):
//! each window watches its project folders and its loose files, and gets one
//! `disk-changed` event per burst of changes. The frontend reads the files again and
//! decides what to do; it compares contents, so the app's own saves change nothing.

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

/// A burst ends after this long without a change...
const QUIET: Duration = Duration::from_millis(150);
/// ...or this long after it started, whichever comes first, so a long rewrite still shows.
const MAX_WAIT: Duration = Duration::from_millis(800);
/// More paths than this in one burst (a `git checkout`) and the window re-checks everything.
const MAX_PATHS: usize = 500;

/// Folders whose changes never matter: latexmk's output, git's own files, and the folders
/// the tree skips.
const IGNORED_DIRS: &[&str] = &["build", ".git", "node_modules", "target"];

/// One watcher per window label. Replacing or dropping it stops its thread.
#[derive(Default)]
pub struct Watchers(Mutex<HashMap<String, RecommendedWatcher>>);

/// The event a window receives: the paths that changed, or `everything` when there were
/// too many to list (or the OS lost track).
#[derive(Debug, Clone, Serialize, PartialEq, Default)]
pub struct DiskChange {
    pub paths: Vec<String>,
    pub everything: bool,
}

/// What a window watches: folders (with everything under them) and single files.
#[derive(Debug, Clone, Default)]
struct Watched {
    /// (as the frontend named it, as the OS reports it). They differ under a symlink,
    /// e.g. `/tmp` and `/private/tmp`.
    roots: Vec<(PathBuf, PathBuf)>,
    files: Vec<(PathBuf, PathBuf)>,
}

impl Watched {
    fn new(roots: &[String], files: &[String]) -> Self {
        let pair = |p: &String| {
            let given = PathBuf::from(p);
            let real = real_path(&given);
            (given, real)
        };
        Watched {
            roots: roots.iter().map(pair).collect(),
            files: files.iter().map(pair).collect(),
        }
    }

    /// The path as the frontend knows it, when a change there matters; None otherwise.
    fn relevant(&self, path: &Path) -> Option<PathBuf> {
        for (given, real) in &self.files {
            if path == real || path == given {
                return Some(given.clone());
            }
        }
        for (given, real) in &self.roots {
            for base in [real, given] {
                if let Ok(rest) = path.strip_prefix(base) {
                    let ignored = rest.components().any(|c| {
                        c.as_os_str()
                            .to_str()
                            .is_some_and(|name| IGNORED_DIRS.contains(&name))
                    });
                    // The folder itself (its listing changed): named without a trailing slash.
                    return (!ignored).then(|| {
                        if rest.as_os_str().is_empty() {
                            given.clone()
                        } else {
                            given.join(rest)
                        }
                    });
                }
            }
        }
        None
    }

    /// The folders to hand to the OS: each root, and the folder of each loose file (a
    /// file watched by itself is lost once an editor replaces it by renaming).
    fn targets(&self) -> Vec<(PathBuf, RecursiveMode)> {
        let mut out: Vec<(PathBuf, RecursiveMode)> = self
            .roots
            .iter()
            .map(|(given, _)| (given.clone(), RecursiveMode::Recursive))
            .collect();
        let mut dirs = BTreeSet::new();
        for (given, _) in &self.files {
            let inside_root = self.roots.iter().any(|(root, _)| given.starts_with(root));
            if let (false, Some(dir)) = (inside_root, given.parent()) {
                dirs.insert(dir.to_path_buf());
            }
        }
        out.extend(dirs.into_iter().map(|d| (d, RecursiveMode::NonRecursive)));
        out
    }
}

/// The path with symlinks resolved, when it exists (or its folder does); else as given.
fn real_path(path: &Path) -> PathBuf {
    if let Ok(real) = path.canonicalize() {
        return real;
    }
    match (path.parent(), path.file_name()) {
        (Some(dir), Some(name)) => dir
            .canonicalize()
            .map(|d| d.join(name))
            .unwrap_or_else(|_| path.to_path_buf()),
        _ => path.to_path_buf(),
    }
}

/// What the OS watcher thread passes on: changed paths, or "lost track, re-check all".
enum Raw {
    Paths(Vec<PathBuf>),
    Rescan,
}

/// Waits for the next burst and returns it, already filtered; None once the watcher is
/// gone (the channel closed). A burst with nothing relevant in it is skipped.
fn next_burst(rx: &Receiver<Raw>, watched: &Watched) -> Option<DiskChange> {
    loop {
        let first = rx.recv().ok()?;
        let started = Instant::now();
        let mut paths = BTreeSet::new();
        let mut everything = false;
        let mut take = |raw: Raw, paths: &mut BTreeSet<String>| match raw {
            Raw::Rescan => everything = true,
            Raw::Paths(list) => {
                for path in list {
                    if let Some(known) = watched.relevant(&path) {
                        paths.insert(known.to_string_lossy().into_owned());
                    }
                }
            }
        };
        take(first, &mut paths);
        loop {
            let left = MAX_WAIT.saturating_sub(started.elapsed());
            if left.is_zero() {
                break;
            }
            match rx.recv_timeout(QUIET.min(left)) {
                Ok(raw) => take(raw, &mut paths),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return None,
            }
        }
        if everything || paths.len() > MAX_PATHS {
            return Some(DiskChange {
                paths: Vec::new(),
                everything: true,
            });
        }
        if !paths.is_empty() {
            return Some(DiskChange {
                paths: paths.into_iter().collect(),
                everything: false,
            });
        }
    }
}

/// Starts watching what `watched` names; `on_change` gets each burst, from a thread of its
/// own, until the returned watcher is dropped.
fn start(
    watched: Watched,
    on_change: impl Fn(DiskChange) + Send + 'static,
) -> Result<RecommendedWatcher, String> {
    let (tx, rx) = channel::<Raw>();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else {
            let _ = tx.send(Raw::Rescan);
            return;
        };
        if event.need_rescan() {
            let _ = tx.send(Raw::Rescan);
        } else if !matches!(event.kind, EventKind::Access(_)) {
            let _ = tx.send(Raw::Paths(event.paths));
        }
    })
    .map_err(|e| format!("Couldn't watch for changes: {e}"))?;
    for (path, mode) in watched.targets() {
        // A folder that's gone is shown as missing; nothing to watch there.
        let _ = watcher.watch(&path, mode);
    }
    std::thread::spawn(move || {
        while let Some(change) = next_burst(&rx, &watched) {
            on_change(change);
        }
    });
    Ok(watcher)
}

/// Watches `roots` (recursively) and `files` for this window, replacing what it watched
/// before. Paths that can't be watched (a missing folder) are skipped.
#[tauri::command]
pub fn watch_paths(
    window: WebviewWindow,
    roots: Vec<String>,
    files: Vec<String>,
) -> Result<(), String> {
    let app = window.app_handle().clone();
    let label = window.label().to_string();
    let target = label.clone();
    let watcher = start(Watched::new(&roots, &files), move |change| {
        let _ = app.emit_to(target.as_str(), "disk-changed", change);
    })?;
    // Dropping the previous watcher closes its channel, which ends its thread.
    window
        .state::<Watchers>()
        .0
        .lock()
        .unwrap()
        .insert(label, watcher);
    Ok(())
}

/// The window is gone: stop watching for it.
pub fn forget(app: &AppHandle, label: &str) {
    app.state::<Watchers>().0.lock().unwrap().remove(label);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::Sender;

    fn watched() -> Watched {
        Watched::new(
            &["/p/thesis".to_string()],
            &["/loose/notes.tex".to_string()],
        )
    }

    #[test]
    fn keeps_project_files_and_loose_files_only() {
        let w = watched();
        let rel = |p: &str| {
            w.relevant(Path::new(p))
                .map(|p| p.to_string_lossy().into_owned())
        };
        assert_eq!(
            rel("/p/thesis/main.tex").as_deref(),
            Some("/p/thesis/main.tex")
        );
        assert_eq!(
            rel("/p/thesis/refs/a.bib").as_deref(),
            Some("/p/thesis/refs/a.bib")
        );
        assert_eq!(rel("/loose/notes.tex").as_deref(), Some("/loose/notes.tex"));
        assert_eq!(rel("/loose/other.tex"), None);
        assert_eq!(rel("/elsewhere/x.tex"), None);
        assert_eq!(rel("/p/thesis").as_deref(), Some("/p/thesis"));
    }

    #[test]
    fn ignores_build_output_and_git() {
        let w = watched();
        for path in [
            "/p/thesis/build/main.pdf",
            "/p/thesis/chapters/build/x.aux",
            "/p/thesis/.git/index",
            "/p/thesis/node_modules/a.tex",
        ] {
            assert_eq!(w.relevant(Path::new(path)), None, "{path}");
        }
    }

    #[test]
    fn watches_roots_and_the_folders_of_loose_files_outside_them() {
        let w = Watched::new(
            &["/p/thesis".to_string()],
            &[
                "/loose/a.tex".to_string(),
                "/loose/b.tex".to_string(),
                "/p/thesis/x.tex".to_string(),
            ],
        );
        let targets: Vec<_> = w
            .targets()
            .into_iter()
            .map(|(p, mode)| {
                (
                    p.to_string_lossy().into_owned(),
                    mode == RecursiveMode::Recursive,
                )
            })
            .collect();
        assert_eq!(
            targets,
            [("/p/thesis".into(), true), ("/loose".into(), false)]
        );
    }

    fn send(tx: &Sender<Raw>, paths: &[&str]) {
        tx.send(Raw::Paths(paths.iter().map(PathBuf::from).collect()))
            .unwrap();
    }

    #[test]
    fn a_burst_of_changes_arrives_once() {
        let (tx, rx) = channel();
        send(&tx, &["/p/thesis/main.tex"]);
        send(&tx, &["/p/thesis/main.tex", "/p/thesis/refs.bib"]);
        send(&tx, &["/p/thesis/build/main.pdf"]);
        drop(tx);
        // The channel closes inside the burst: nothing more will come.
        assert_eq!(next_burst(&rx, &watched()), None);

        let (tx, rx) = channel();
        send(&tx, &["/p/thesis/main.tex"]);
        send(&tx, &["/p/thesis/main.tex", "/p/thesis/refs.bib"]);
        let burst = next_burst(&rx, &watched()).unwrap();
        assert_eq!(burst.paths, ["/p/thesis/main.tex", "/p/thesis/refs.bib"]);
        assert!(!burst.everything);
        drop(tx);
    }

    #[test]
    fn a_burst_of_only_ignored_changes_sends_nothing() {
        let (tx, rx) = channel();
        send(&tx, &["/p/thesis/build/main.pdf", "/p/thesis/.git/index"]);
        let w = watched();
        let handle = std::thread::spawn(move || next_burst(&rx, &w));
        std::thread::sleep(QUIET * 2);
        send(&tx, &["/p/thesis/main.tex"]);
        let burst = handle.join().unwrap().unwrap();
        assert_eq!(burst.paths, ["/p/thesis/main.tex"]);
        drop(tx);
    }

    #[test]
    fn too_many_changes_or_a_lost_track_mean_everything() {
        let (tx, rx) = channel();
        let many: Vec<String> = (0..=MAX_PATHS)
            .map(|i| format!("/p/thesis/f{i}.tex"))
            .collect();
        send(&tx, &many.iter().map(String::as_str).collect::<Vec<_>>());
        assert!(next_burst(&rx, &watched()).unwrap().everything);

        tx.send(Raw::Rescan).unwrap();
        assert!(next_burst(&rx, &watched()).unwrap().everything);
        drop(tx);
    }

    /// The real thing: FSEvents on a temporary folder (whose path goes through the
    /// `/var` → `/private/var` link), reported with the path as the window named it.
    #[test]
    fn reports_real_changes_once_and_skips_build_output() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_string_lossy().into_owned();
        std::fs::create_dir(dir.path().join("build")).unwrap();
        let loose_dir = tempfile::tempdir().unwrap();
        let loose = loose_dir
            .path()
            .join("notes.tex")
            .to_string_lossy()
            .into_owned();
        std::fs::write(&loose, "old").unwrap();
        let (tx, rx) = channel();
        let _watcher = start(
            Watched::new(std::slice::from_ref(&root), std::slice::from_ref(&loose)),
            move |change| {
                let _ = tx.send(change);
            },
        )
        .unwrap();
        // FSEvents needs a moment before the stream reports anything.
        std::thread::sleep(Duration::from_millis(300));

        std::fs::write(dir.path().join("main.tex"), "a").unwrap();
        std::fs::write(dir.path().join("refs.bib"), "b").unwrap();
        std::fs::write(dir.path().join("build/main.pdf"), "pdf").unwrap();
        std::fs::write(&loose, "new").unwrap();

        let mut seen = BTreeSet::new();
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if let Ok(change) = rx.recv_timeout(Duration::from_millis(400)) {
                assert!(!change.everything);
                seen.extend(change.paths);
            } else if seen.len() >= 3 {
                break;
            }
        }
        // FSEvents may also report the folder itself, whose listing changed.
        seen.remove(&root);
        let expected: BTreeSet<String> = [
            format!("{root}/main.tex"),
            format!("{root}/refs.bib"),
            loose,
        ]
        .into_iter()
        .collect();
        assert_eq!(seen, expected);
    }
}
