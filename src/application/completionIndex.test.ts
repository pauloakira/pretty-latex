import { describe, expect, it } from "vitest";
import { CompletionIndex } from "./completionIndex";

const scan = {
  sources: [
    { path: "/p/main.tex", text: "\\newcommand{\\R}{\\mathbb{R}}\n\\label{sec:intro}" },
    { path: "/p/chapters/a.tex", text: "\\label{fig:old}\n\\newenvironment{note}{}{}" },
    { path: "/p/refs.bib", text: "@book{knuth84, author = {Knuth, Donald}, year = 1984, title = {The TeXbook}}" },
  ],
  files: ["/p/main.tex", "/p/chapters/a.tex", "/p/img/plot.png"],
};

describe("CompletionIndex", () => {
  it("collects labels, citations, macros, environments and files of a project", () => {
    const index = new CompletionIndex();
    index.setScan("/p", scan);
    const result = index.index("/p", [], { path: "/p/main.tex", text: scan.sources[0].text });
    expect(result.labels).toEqual(
      expect.arrayContaining([
        { name: "sec:intro", file: "main.tex" },
        { name: "fig:old", file: "a.tex" },
      ]),
    );
    expect(result.citations.map((c) => c.key)).toEqual(["knuth84"]);
    expect(result.commands.map((c) => c.name)).toEqual(["R"]);
    expect(result.environments).toEqual(["note"]);
    expect(result.files).toEqual(["main.tex", "chapters/a.tex", "img/plot.png"]);
  });

  it("uses the open tabs' unsaved text instead of the disk", () => {
    const index = new CompletionIndex();
    index.setScan("/p", scan);
    const open = [{ path: "/p/chapters/a.tex", text: "\\label{fig:new}" }];
    const result = index.index("/p", open, { path: "/p/main.tex", text: "\\label{sec:typed}" });
    const names = result.labels.map((l) => l.name);
    expect(names).toContain("fig:new");
    expect(names).toContain("sec:typed");
    expect(names).not.toContain("fig:old");
    expect(names).not.toContain("sec:intro");
  });

  it("gives a loose file only its own text", () => {
    const index = new CompletionIndex();
    index.setScan("/p", scan);
    const result = index.index(null, [{ path: "/p/main.tex", text: "\\label{x}" }], {
      path: "/tmp/notes.tex",
      text: "\\label{mine}\n\\newcommand\\N{\\mathbb N}",
    });
    expect(result.labels).toEqual([{ name: "mine", file: "notes.tex" }]);
    expect(result.commands.map((c) => c.name)).toEqual(["N"]);
    expect(result.files).toEqual([]);
  });

  it("forgets a dropped project", () => {
    const index = new CompletionIndex();
    index.setScan("/p", scan);
    index.drop("/p");
    expect(index.hasScan("/p")).toBe(false);
    expect(index.index("/p", [], { path: null, text: "" }).citations).toEqual([]);
  });
});
