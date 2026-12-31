# Decision log

Short records of choices that shape the codebase. Newest last. Each entry says what we
chose, what else we weighed, and why.

## D1 — App stack: Tauri 2 + React + TypeScript (2026-11-22)

**Chosen:** Tauri 2 (Rust core) with a React + TypeScript frontend built by Vite. The
editor will be CodeMirror 6 and the PDF preview pdf.js. Builds run through `latexmk` from
the user's TeX install.

**Weighed against:** a native SwiftUI/AppKit app.

| Need | Tauri 2 + web UI | SwiftUI / AppKit |
|------|------------------|------------------|
| Glass window (real blur behind a tint) | `windowEffects` gives native `NSVisualEffectView` vibrancy; the UI on top is CSS | Native, best-in-class |
| Code editor with LaTeX highlighting, autocomplete | CodeMirror 6: mature, fast, extensible | `NSTextView` + a hand-built highlighter and completion |
| PDF preview with zoom and SyncTeX highlights | pdf.js, already proven in pretty-markdown | PDFKit, very good |
| Reuse from pretty-markdown | Same stack: CodeMirror setup, pdf.js viewer, CI, conventions | Nothing carries over |
| Running `latexmk`, watching files | Rust commands (`std::process`, `notify`) | `Process`, `FSEvents` |
| iPad later | Tauri iOS target, as pretty-markdown does | SwiftUI multiplatform |

**Why:** the hard parts of this app are the editor and the PDF pane, and both are already
solved in pretty-markdown with this exact stack. Native would give slightly nicer glass
but means building the editor from scratch. Tauri's vibrancy is the same
`NSVisualEffectView` underneath, so the canvas design (B · Split Glass) is reachable.

**Glass, revised after the first run:** `windowEffects` (`NSVisualEffectView`) turned out
too opaque: the wallpaper disappears. Instead the window is fully transparent, a private
CoreGraphics call sets a small background blur radius (what Terminal does), and a CSS tint
sits on top. Radius and tint are each one value.

**Costs we accept:** the window needs `macOSPrivateApi` for transparency, which rules out
the Mac App Store. Distribution is a signed, notarized `.dmg`, like pretty-markdown.

## D2 — Files: our own Rust commands, one EditorState per tab (2026-11-22)

- **Reading, writing and listing** go through small Rust commands (`src-tauri/src/files.rs`)
  instead of Tauri's fs plugin: no path-scope configuration, and the folder listing (source
  files only, hidden and build output left out, empty folders pruned, capped at 10k
  entries) is one call. Dialogs use the dialog plugin.
- **The file tree shows** `.tex .ltx .bib .sty .cls .bst .bbx .cbx .dtx .ins .txt .md`.
  Build output and images stay hidden until there's a reason to show them.
- **Tabs share one CodeMirror view**; each tab keeps its own `EditorState`, so switching
  keeps text, selection and undo history. A file reopened after closing gets a new key and
  a fresh state.
- **The session** (`session.json` in the app's config folder) stores the open folder, the
  saved tabs and the active one. Unsaved new files aren't restored.

## D3 — Builds: latexmk on save, output in build/ (2026-11-22)

- **⌘S builds.** Every successful save starts a build 250 ms later; saves closer together
  make one build. Starting a build stops the running one (SIGTERM to latexmk's process
  group, so pdflatex and biber stop too), and its result is dropped.
- **Which file builds:** a `% !TEX root = …` line wins; else a file with `\documentclass`
  builds itself; else (a chapter, a `.bib`) the project's `main.tex`; else a lone `.tex`
  builds itself.
- **Engine:** `latexmk -pdf` by default; `% !TEX program = xelatex|lualatex` switches it.
  Runs with `-interaction=nonstopmode -halt-on-error -file-line-error -synctex=1
  -outdir=build`, and `max_print_line=10000` so log lines don't wrap.
- **Finding TeX:** apps started from Finder don't get the shell's PATH, so we look on the
  PATH and then in `/Library/TeX/texbin` (MacTeX), Homebrew, `/usr/local/bin` and TinyTeX.
  Without latexmk the badge says "no TeX" and the status line says what to install.
- **Diagnostics:** errors come from `file:line:` log lines; LaTeX/package warnings from
  "on input line N", put on the main file since the log doesn't say which file. Shown as
  gutter dots and wavy underlines (CodeMirror lint), the count in the badge and the first
  error in the status line.

## D4 — PDF preview: pdf.js in layers, wheel glide (2026-11-22)

- **pdf.js 6.4, legacy build**, loaded lazily (its own chunk), like pretty-markdown. Its
  data files (cmaps, fonts, wasm, ICC) ship with the app via a Vite plugin.
- **No-flash reload:** each build's PDF opens in a new layer under the shown one, hidden
  but laid out; once the page in view has drawn, it swaps in at the same page and offset.
- **Draws 4 pages ahead** of the scroll direction (1 behind) and frees pages further away,
  the numbers pretty-markdown measured. Paused while a wheel glide runs.
- **Wheel glide:** WKWebView applies each wheel delta as one jump, and a fast mouse wheel
  with macOS acceleration sends ~375 px per event, 0–2 per frame, which read as choppy.
  Wheel input on the PDF moves a target instead, and each frame closes a share of the gap
  (70 ms ease, at most 20 ms counted per frame so a slow frame doesn't lurch). Measured in
  the app: 11 scroll steps per burst before, one per frame after. Pinch and sideways
  scrolling stay with the webview.
- **Fit** is pdf.js's "auto": the pane width, at most 125%, so the expanded full-window
  view (⇧⌘\, Esc leaves) shows a readable page.

## D5 — Git: the git command line, commit only what's ticked (2026-11-23)

- **Runs `git`** (PATH, then Homebrew, then `/usr/bin`) rather than a git library: the
  user's config, ignore rules, hooks, SSH keys and keychain credentials apply as in the
  terminal. `GIT_TERMINAL_PROMPT=0` makes a push that needs a password fail with git's
  message instead of waiting on a prompt nobody can see.
- **The repository** is the one containing the open folder (or the active file);
  `git rev-parse --show-toplevel` finds it from any subfolder. Not a repository: no
  git icon.
- **Commit** stages and commits exactly the ticked files (`git add -A -- paths` then
  `git commit -- paths`), so anything else already staged stays out. New files are
  listed one by one (`--untracked-files=all`). Files are what's on disk: unsaved editor
  changes aren't included, and the panel says so.
- **Push** pushes the current branch; its first push sets the upstream on `origin` (or the
  only remote). A failed push after a good commit keeps the commit and says so.

## D6 — Several windows, one project each (2026-11-23)

> The one-project-per-window part is superseded by D9: a window now holds several
> projects. Sessions per window, per-main-file builds and Finder routing still apply.

- **⇧⌘N** opens a window (copied from the main window's config, cascaded from the focused
  one, with the same glass). **⇧⌘W** closes one, asking first if files are unsaved.
  Opening a folder that another window has open brings that window forward instead.
- **Sessions per window:** `session.json` is `{"windows": {label: session}}`; the old
  single-session file is read as the main window's. Closing a window forgets its session,
  except when quitting or when it's the last window, so all windows come back on launch.
  If main was closed, it takes over another window's session next launch.
- **Builds per document:** a build stops only the running build of the same main file, so
  two windows build independently.
- **Finder opens** go to the window whose folder holds the file (the deepest if folders
  nest), else the focused window. Each window listens to its own events only.
- **Window titles** are "<folder> — pretty-latex" for the Window menu and Mission Control.

## D7 — SyncTeX through the `synctex` tool (2026-11-23)

- **⌘↵** in the editor (ahead of CodeMirror's own ⌘↵) asks `synctex view` where the line
  went; the boxes it lists on the first page are joined into one spot, scrolled to a third
  of the way down the pane and tinted teal for a moment. A hidden PDF is shown first.
- **⌘-click** on a page asks `synctex edit` for the source line; it opens that file (or
  switches to its tab), puts the cursor on the line and tints it. A ⌘-click on a link jumps
  to the source rather than following the link. An expanded PDF steps back to show it.
- **Coordinates:** SyncTeX measures in PDF points from the page's top-left; pdf.js's page
  viewport (known for every page before it's drawn) converts both ways. The highlight sits
  on the scrolling layer, not inside the page, since pdf.js clears pages it redraws.
- **The tool** comes with every TeX install and reads the `.synctex.gz` latexmk already
  writes (`-synctex=1`), so there's no SyncTeX parser of our own to maintain.

## D8 — Asking about unsaved files on close and quit (2026-11-23)

- **Closing a window** (red button, ⇧⌘W, Window › Close) goes through the webview's
  `onCloseRequested`. With unsaved files it asks **Save / Don't Save / Cancel**. Save writes
  every unsaved file, asking where to put new ones; a cancelled save dialog keeps the
  window open.
- **⌘Q:** AppKit's standard Quit ends the app without an event tao passes on, so the app
  menu's Quit is our own item. Each window reports how many unsaved files it has. Quit
  asks those windows one at a time, the focused one first. Each answers by continuing the
  quit or, on Cancel, stopping it. With nothing unsaved the app quits at once.
- **Not covered:** Quit from the Dock menu and logging out still go straight to AppKit
  and don't ask.

## D9 — Several projects in one window (2026-12-01)

Supersedes the "one project each" part of D6. Designs B4 and B5 on the canvas; the user's
eight decisions are on the design card.

- **A window holds a list of project folders**, each a root in the tree that folds like a
  folder, with its colour, unsaved count (●n), git changes (±n) and last build (✓/✗).
  ⇧⌘O, the **+** in the tree header and dropping a folder on the window add one; a root's
  context menu builds it, opens its git panel, moves it to a new window, reveals it in
  Finder or removes it (asking about its unsaved files; files stay on disk).
- **Projects don't nest:** a folder inside an open project, or holding one, is refused
  with the reason under the tree. A folder another window has brings that window forward.
- **Everything follows the active tab's project:** the build badge, the PDF (switching
  tabs switches PDFs), SyncTeX, the status line ("project › path") and the git panel. ⌘S
  builds only the saved file's project. Build state is kept per project, so each root
  keeps its last status and PDF.
- **Loose files** (outside every project, e.g. a Finder open) are listed under "Other",
  with their folder and no build or git status. They build on their own main file.
- **Sessions** are version 2: `{projects: [{root, collapsed}], tabs, active}`. Version 1
  (`project`) still loads as a one-project window. A project folder that's gone at launch
  stays in the tree and the session as "folder not found", with a note in the status line,
  and nothing in it opens.
- **Finder opens** go to the window with the deepest project holding the file, else the
  focused window as a loose file. The window title is the first project's name, "+n" for
  the rest.

## D10 — Completion: one curated catalogue and a per-project index (2026-12-02)

Card KAN-32. A VS Code (LaTeX Workshop)-style popup, built on `@codemirror/autocomplete`.

- **Where it opens:** after `\` (commands), in `\begin{…}`/`\end{…}` (environments), in
  `\ref{…}` and its relatives (labels), in any `\…cite…{…}` (bibliography keys, one at a
  time after commas) and in `\input`/`\include`/`\includegraphics` (paths). Never inside a
  `%` comment. Tab or Enter accepts, Esc closes; with the popup closed Tab indents as
  before, and ⌘↵ (SyncTeX) is untouched.
- **One curated catalogue** (`domain/latexCatalogue.ts`): LaTeX core, amsmath/amssymb,
  graphicx, hyperref, natbib/biblatex, Greek letters and common symbols, each with a short
  description; commands with arguments insert as snippets with tab stops. Not driven by
  `\usepackage`: a static list is predictable and small, and covers what people type.
- **Environments:** `\begin` inserts `\begin{env}` … `\end{env}` with both names edited
  together. Picking a name after a fresh `\begin{` inserts the whole block, with a full
  template for figure, table, equation, align, itemize, enumerate and a few others; inside
  an existing `\begin{…}` it only renames. After `\end{` the environment still open comes
  first. Linked names need one cursor per name, so the editor now allows multiple
  selections (which also turns on ⌘-click for extra cursors, as in VS Code).
- **Project index** (`application/completionIndex.ts`): labels, `.bib` entries (author,
  year, title), `\newcommand`/`\renewcommand`/`\providecommand`/`\DeclareMathOperator`/
  `\def` commands and `\newenvironment`/`\newtheorem` environments, and the project's
  `.tex` files and images. "Project" is the active tab's project (D9); a loose file
  completes from its own text only. Open tabs count with their unsaved text.
- **A dedicated Rust command, `scan_project`,** reads every `.tex`/`.sty`/`.cls`/`.bib`
  (up to 1 MB each) and lists `.tex` and image files in one call, skipping hidden folders
  and `build/`. One IPC round trip instead of one `read_text_file` per file, and
  `list_project` hides images, which `\includegraphics` needs. It runs when a project
  opens, when its tree is relisted and after a save, never while typing. The popup merges
  that scan with the open tabs when it opens; each file's facts are cached by its text, so
  only the file that changed is rescanned.
- **Auto-closing brackets** (`closeBrackets` from the same package, added to the card
  later): `{`, `[` and `(` add their closer or wrap the selection, typing the closer next
  to it steps over it, and Backspace in an empty pair deletes both. Not quotes (LaTeX
  opens them with backticks and closes them with apostrophes) and not `$`: typing `$$` for
  display math would step over the auto-inserted dollar instead of opening `$$…$$`, so a
  pair there does more harm than good. After an escaping backslash (`\{`, `\[`, `\(`)
  nothing is added, since the closer would be `\}`, `\]` or `\)`. Snippets insert their
  own braces, so they never double; `\ref{` and `\cite{` open their popups inside the
  closed pair; and a fresh `\begin{` with its auto-closed `}` still gets the whole block,
  while one that already has its `\end` (an unmatched `\end` named like it) is only
  renamed.
- **Look:** the glass tooltip of the lint messages, monospace, the accent for the
  selected row and the matched letters, a small coloured glyph per kind. A command's
  description shows on the selected row only; labels, citations and files show theirs
  (file, authors and title) on every row.

## D12 — Files changed on disk by other programs (2026-12-30)

A file was read once, when its tab opened, and ⌘S wrote the tab over whatever was on disk.
An agent (Codex, Claude Code), `git checkout` or another editor changing a `.tex` or
`.bib` went unseen, and the next save destroyed its work (KAN-178).

- **Mechanism: a Rust watcher per window** (`src-tauri/src/watch.rs`, the `notify` crate,
  FSEvents on macOS), not the Tauri fs plugin's watch: the frontend tells it the window's
  project folders (recursive) and its loose files (their folder, non-recursive, so a file
  an editor replaces by renaming is still followed), and it sends that window one
  `disk-changed` event per burst. A burst ends after 150 ms without a change or 800 ms
  after it began, so an agent rewriting twenty files, or a checkout, is handled once.
  More than 500 paths (or the OS saying it lost track) becomes "re-check everything".
  Changes under `build/`, `.git/`, `node_modules/` and `target/` are dropped in Rust. The
  window coming to the front re-checks the open files as a safety net.
- **Events are hints; contents decide.** On an event the window reads the touched open
  files and the rule in `reconcile` (`application/documents.ts`) picks the outcome: gone →
  keep the tab and its text, marked missing (struck-through title, a strip saying ⌘S
  writes it back; it counts as unsaved, so closing or quitting asks); the same as the tab
  → in sync; the same as the text last read or saved → nothing; a clean tab → take the new
  text; unsaved edits → never touched, the disk text waits behind a "changed on disk"
  strip with **Reload** (take it) and **Keep mine** (count it as seen, so the next ⌘S
  saves over it without asking again). Because the rule compares text, the app's own
  saves (and the build, whose output is in `build/`) never cause a reload or a notice,
  with no "ignore my next write" bookkeeping that a slow disk or a second window could
  defeat. Mtimes aren't used: some tools keep them, and equal text is what matters.
- **Save guard:** ⌘S on a file reads it first; if it differs from both the text last read
  and the tab's text, a dialog asks before overwriting. Cancel leaves the file alone and
  shows the strip. This works even when no event came (a network disk, a missed burst).
- **The editor follows** through a per-document `version`: when it moves, the tab's
  `EditorState` (the one shown, or the saved one in the `states` map for a background
  tab) gets one change covering only the span that differs, so the cursor and the scroll
  stay put as far as the new text allows. **Undo:** the reload is a single undo step of
  its own, so ⌘Z returns to the text before the reload (as an unsaved change, which ⌘S
  would then save over the other program's version). Resetting the history was the other
  option; keeping it matches VS Code and loses nothing.
- **Tree and completion:** the touched projects are listed again; a new listing makes the
  completion index rescan that project, so new labels, `.bib` keys and macros appear. A
  focus re-check keeps an unchanged listing as is, so it costs no rescan.
- **No build:** an outside change only reads. Builds still start on ⌘S (or the project
  menu), as before; rebuilding on outside changes is out of scope.
- Not done: merging the disk version into unsaved edits, a diff view, following a rename
  to the new name (the tab is marked missing instead).
