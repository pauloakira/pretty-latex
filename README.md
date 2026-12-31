# pretty-latex

A minimal LaTeX editor for macOS that feels like writing in a terminal: a translucent glass
window, a monospace editor, and a live PDF beside it that you can hide.

It deliberately does far less than VS Code or Overleaf. You open a folder, write, press ⌘S,
and read the PDF.

![pretty-latex: a LaTeX source file on the left, its built PDF on the right](docs/images/split-glass-default.webp)

## Install

### Ask your AI coding agent (easiest)

Paste this into **Claude Code**, **Codex**, **Cursor**, or any coding agent that can run
commands on your Mac:

```text
Install the pretty-latex macOS app from https://github.com/pauloakira/pretty-latex by following its INSTALL.md.
```

The agent checks what's missing (Xcode tools, Node.js, Rust, a TeX distribution) and asks
before installing anything. Then it builds and installs the app. Chat assistants without
terminal access, such as ChatGPT or Claude on the web, can't install it for you. Give them
the same prompt and they'll walk you through the steps.

### One command

```bash
git clone https://github.com/pauloakira/pretty-latex.git ~/.pretty-latex && ~/.pretty-latex/scripts/install.sh
```

This needs the Xcode Command Line Tools, Node.js 20.19+ and Rust. The script checks for them
and tells you what's missing. To build documents you also need MacTeX or TinyTeX, which
provide `latexmk`. The app lands in `/Applications` and opens `.tex` files. Run
`~/.pretty-latex/scripts/install.sh` again to update.

Prerequisites, uninstalling and troubleshooting are in **[INSTALL.md](INSTALL.md)**.

## Features

- **Glass window.** The window is fully transparent, with a light background blur and a
  tint, like Terminal. The wallpaper shows through.
- **Monospace editor.** CodeMirror 6 with LaTeX highlighting, find and replace (⌘F) and
  tabs. Each tab keeps its own undo history.
- **Builds on save.** ⌘S runs `latexmk` from your own TeX install. Output goes to `build/`.
  `% !TEX root = …` and `% !TEX program = xelatex|lualatex` are honoured. Without them,
  chapter files build the project's `main.tex`.
- **Completion as you type.** Type `\` for a list of commands with a short description;
  Tab or Enter inserts one, with tab stops for its arguments. `\begin` adds the matching
  `\end`, and figure, table, equation, align and the lists come as full templates.
  `\ref{`, `\cite{` and `\input{`/`\includegraphics{` suggest the project's labels,
  `.bib` keys (with author, year and title) and files, and its own `\newcommand`s join
  the list.
- **Auto-closing brackets.** `{`, `[` and `(` add their closer, or wrap the selected text;
  typing the closer steps over it, and Backspace removes an empty pair. Dollars and
  quotes are left alone.
- **Errors where they happened.** Build errors and warnings show as gutter dots and wavy
  underlines, with the count in the badge and the first error in the status line.
- **Live PDF.** pdf.js renders the PDF beside the editor. It reloads without a flash and
  keeps your page. Hide the PDF (⌘\\), or expand it to the whole window (⇧⌘\\).
- **SyncTeX.** ⌘↵ in the editor jumps to that spot in the PDF. ⌘-click in the PDF jumps to
  the source line.
- **Several projects in one tree.** Add project folders with ⇧⌘O, the **+** or by dropping
  them on the window. Each one folds like a folder and shows its unsaved files, git
  changes and last build; files from elsewhere are listed under "Other". The PDF, the
  build badge and the git panel follow the active tab's project. The tree folds to a thin
  rail (⌘B).
- **Git.** Tick files, commit and push from a small panel (⇧⌘G). It uses your own `git`,
  config and keys.
- **Several windows.** Open another window with ⇧⌘N. Every window and its projects come
  back on the next launch.
- **Never loses work by accident.** Closing a window or quitting with unsaved files asks
  Save / Don't Save / Cancel.
- **Sees changes from other programs.** When an agent, git or another editor changes an
  open file, its tab shows the new text within a second, keeping your place (⌘Z undoes
  it). A tab with unsaved edits is never changed silently: a strip offers Reload or Keep
  mine, and ⌘S asks before saving over the other program's version. A deleted file keeps
  its tab, struck through, until ⌘S writes it back. The tree and completion follow too;
  `build/` and `.git/` are ignored, and nothing builds until you save.
- **Native.** Double-click a `.tex` in Finder to open it. No account and no network access.

## Screenshots

| File tree open (⌘B) | PDF hidden (⌘\\) |
|:---:|:---:|
| ![The file tree open on the left of the editor](docs/images/split-glass-file-tree.webp) | ![The editor alone, with the PDF pane hidden](docs/images/split-glass-pdf-hidden.webp) |

These images are design renderings of the layouts. The app follows them, though a few
details, such as the citation preview, aren't built yet.

## Keyboard shortcuts

| Action | Shortcut |
|--------|----------|
| New file / open file / add project folder | ⌘N / ⌘O / ⇧⌘O |
| Save (and build) / save as | ⌘S / ⇧⌘S |
| Close tab / next tab / previous tab | ⌘W / ⇧⌘] / ⇧⌘[ |
| New window / close window | ⇧⌘N / ⇧⌘W |
| Toggle file tree | ⌘B |
| Toggle PDF / expand PDF (Esc leaves) | ⌘\\ / ⇧⌘\\ |
| Source → PDF / PDF → source | ⌘↵ / ⌘-click |
| Git panel / commit from it | ⇧⌘G / ⌘↵ |
| Find and replace | ⌘F |
| Completion: accept / close / next tab stop | Tab or ↵ / Esc / Tab |
| Quit (asks about unsaved files) | ⌘Q |

## Develop

```bash
npm install
```

```bash
npm run tauri dev
```

Checks, the same ones CI runs:

```bash
npm run typecheck && npm test && npm run build
```

```bash
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

The stack is Tauri 2 (Rust), React and TypeScript with Vite, CodeMirror 6 and pdf.js.
[docs/DECISIONS.md](docs/DECISIONS.md) explains each structural choice. Conventions for
contributors (and coding agents) are in [CLAUDE.md](CLAUDE.md).

## License

[MIT](LICENSE) © 2026 Paulo Akira.
