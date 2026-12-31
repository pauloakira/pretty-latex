import { redo, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cursorBottomMargin, Editor, reloadSpec, type CursorStyle } from "./Editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Editor", () => {
  let container: HTMLDivElement;
  let root: Root;

  type Extra = { cursorStyle?: CursorStyle; onChange?: (key: string, doc: string) => void };

  function mount(doc: string, props: Extra = {}) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<Editor docKey="a" text={doc} {...props} />));
    const view = EditorView.findFromDOM(container.querySelector(".cm-editor") as HTMLElement);
    if (!view) throw new Error("editor did not mount");
    return view;
  }

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("keeps a third of the editor below the cursor when it scrolls", () => {
    const view = mount("a\nb\n");
    Object.defineProperty(view.scrollDOM, "clientHeight", { configurable: true, value: 900 });
    const bottoms = view.state.facet(EditorView.scrollMargins).map((margins) => margins(view)?.bottom);
    expect(bottoms).toContain(300);
  });

  it("shows the document with line numbers", () => {
    mount("\\section{A}\ntext\n");
    expect(container.querySelector(".cm-content")?.textContent).toContain("\\section{A}");
    const numbers = [...container.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].map((el) => el.textContent);
    expect(numbers).toEqual(expect.arrayContaining(["1", "2", "3"]));
  });

  it("highlights commands and math with their own classes", () => {
    mount("\\section{A} $x$");
    const spanFor = (text: string) =>
      [...container.querySelectorAll(".cm-line span")].find((span) => span.textContent === text);
    const command = spanFor("\\section");
    const math = spanFor("$x$");
    expect(command?.className).toBeTruthy();
    expect(math?.className).toBeTruthy();
    expect(command?.className).not.toBe(math?.className);
  });

  it("uses the block cursor by default and a bar on request", () => {
    mount("x");
    expect(container.querySelector(".cm-editor")?.classList.contains("cm-block-cursor")).toBe(true);
    act(() => root.unmount());
    container.remove();
    mount("x", { cursorStyle: "bar" });
    expect(container.querySelector(".cm-editor")?.classList.contains("cm-block-cursor")).toBe(false);
  });

  it("reports edits and supports undo and redo", () => {
    const onChange = vi.fn();
    const view = mount("abc", { onChange });
    act(() => view.dispatch({ changes: { from: 3, insert: "d" }, userEvent: "input.type" }));
    expect(onChange).toHaveBeenLastCalledWith("a", "abcd");

    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe("abc");
    act(() => {
      redo(view);
    });
    expect(view.state.doc.toString()).toBe("abcd");
  });

  it("keeps each document's text and undo history when switching between them", () => {
    const onChange = vi.fn();
    const view = mount("first", { onChange });
    act(() => view.dispatch({ changes: { from: 5, insert: "!" } }));

    act(() => root.render(<Editor docKey="b" text="second" onChange={onChange} />));
    expect(view.state.doc.toString()).toBe("second");
    act(() => view.dispatch({ changes: { from: 0, insert: ">" } }));
    expect(onChange).toHaveBeenLastCalledWith("b", ">second");

    act(() => root.render(<Editor docKey="a" text="ignored" onChange={onChange} />));
    expect(view.state.doc.toString()).toBe("first!");
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe("first");
  });

  it("forgets a closed document, so reopening its key starts from the given text", () => {
    const view = mount("old");
    act(() => view.dispatch({ changes: { from: 3, insert: " edit" } }));
    act(() => root.render(<Editor docKey="b" text="b" openKeys={["b"]} />));
    act(() => root.render(<Editor docKey="a" text="fresh" openKeys={["a", "b"]} />));
    expect(view.state.doc.toString()).toBe("fresh");
  });

  it("takes text reloaded from disk, keeping the cursor, as one undo step", () => {
    const onChange = vi.fn();
    const view = mount("one\ntwo\nthree\n", { onChange });
    act(() => view.dispatch({ selection: { anchor: 8 } })); // at "three"
    const reload = (text: string, version: number) =>
      act(() => root.render(<Editor docKey="a" text={text} reloads={[{ key: "a", text, version }]} onChange={onChange} />));
    reload("one\nTWO, longer\nthree\n", 1);
    expect(view.state.doc.toString()).toBe("one\nTWO, longer\nthree\n");
    expect(view.state.sliceDoc(view.state.selection.main.head, view.state.selection.main.head + 5)).toBe("three");
    // The same version again changes nothing.
    reload("ignored", 1);
    expect(view.state.doc.toString()).toBe("one\nTWO, longer\nthree\n");
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe("one\ntwo\nthree\n");
  });

  it("reloads a document in the background, shown when switched to", () => {
    const view = mount("a-text");
    act(() => root.render(<Editor docKey="b" text="b-text" />));
    act(() => root.render(<Editor docKey="b" text="b-text" reloads={[{ key: "a", text: "a-new", version: 1 }]} />));
    expect(view.state.doc.toString()).toBe("b-text");
    act(() => root.render(<Editor docKey="a" text="a-new" reloads={[{ key: "a", text: "a-new", version: 1 }]} />));
    expect(view.state.doc.toString()).toBe("a-new");
  });

  it("highlights the active line", () => {
    mount("one\ntwo");
    expect(container.querySelector(".cm-activeLine")).not.toBeNull();
  });
});

describe("reloadSpec", () => {
  it("replaces only the part that differs", () => {
    expect(reloadSpec("abcXdef", "abcYYdef")?.changes).toEqual({ from: 3, to: 4, insert: "YY" });
    expect(reloadSpec("aaa", "aaaa")?.changes).toEqual({ from: 3, to: 3, insert: "a" });
    expect(reloadSpec("abc", "")?.changes).toEqual({ from: 0, to: 3, insert: "" });
    expect(reloadSpec("same", "same")).toBeNull();
  });
});

describe("cursorBottomMargin", () => {
  it("is a third of the editor height, never negative", () => {
    expect(cursorBottomMargin(900)).toBe(300);
    expect(cursorBottomMargin(100)).toBe(33);
    expect(cursorBottomMargin(0)).toBe(0);
  });
});
