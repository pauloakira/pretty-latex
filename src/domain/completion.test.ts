import { describe, expect, it } from "vitest";
import {
  commandSnippet,
  commentStart,
  completionContext,
  definedSnippet,
  scanBib,
  scanDefinitions,
  scanLabels,
  shortAuthors,
} from "./completion";
import { CATALOGUE_COMMANDS, CATALOGUE_ENVIRONMENTS } from "./latexCatalogue";

describe("completionContext", () => {
  it("finds a command being typed, from its backslash", () => {
    expect(completionContext("Some \\textb", 100)).toEqual({ kind: "command", from: 105, prefix: "textb" });
    expect(completionContext("\\", 0)).toEqual({ kind: "command", from: 0, prefix: "" });
  });

  it("ignores \\\\ line breaks and plain text", () => {
    expect(completionContext("a \\\\")).toBeNull();
    expect(completionContext("plain words")).toBeNull();
  });

  it("offers nothing inside a comment, but \\% is not a comment", () => {
    expect(completionContext("% see \\ref{")).toBeNull();
    expect(completionContext("text % \\sec")).toBeNull();
    expect(completionContext("50\\% of \\sec")).toMatchObject({ kind: "command", prefix: "sec" });
  });

  it("finds environment names after \\begin{ and \\end{", () => {
    expect(completionContext("  \\begin{fig", 10)).toEqual({
      kind: "environment",
      from: 19,
      prefix: "fig",
      opening: true,
      commandFrom: 12,
    });
    expect(completionContext("\\end{")).toMatchObject({ kind: "environment", prefix: "", opening: false });
  });

  it("finds labels after the reference commands, one key at a time", () => {
    for (const command of ["ref", "eqref", "cref", "autoref", "pageref", "Cref"]) {
      expect(completionContext(`see \\${command}{fig:`)).toMatchObject({ kind: "label", prefix: "fig:" });
    }
    expect(completionContext("\\cref{eq:a, eq:b", 0)).toEqual({ kind: "label", from: 12, prefix: "eq:b" });
  });

  it("finds citation keys after every \\cite variant, with optional arguments and commas", () => {
    for (const command of ["cite", "citep", "citet", "parencite", "textcite", "autocite", "Textcite", "nocite", "footcite"]) {
      expect(completionContext(`\\${command}{kn`)).toMatchObject({ kind: "citation", prefix: "kn" });
    }
    expect(completionContext("\\citep[see][p.~3]{lamport94,kn", 0)).toEqual({ kind: "citation", from: 28, prefix: "kn" });
    expect(completionContext("\\cite{a, ")).toMatchObject({ kind: "citation", prefix: "" });
  });

  it("finds file paths after \\input, \\include and \\includegraphics", () => {
    expect(completionContext("\\input{chapters/in")).toMatchObject({ kind: "file", prefix: "chapters/in", command: "input" });
    expect(completionContext("\\include{")).toMatchObject({ kind: "file", prefix: "", command: "include" });
    expect(completionContext("\\includegraphics[width=0.5\\linewidth]{img/")).toMatchObject({
      kind: "file",
      prefix: "img/",
      command: "graphics",
    });
  });

  it("stops once the argument is closed", () => {
    expect(completionContext("\\ref{a} and")).toBeNull();
    expect(completionContext("\\begin{figure} x")).toBeNull();
  });
});

describe("commentStart", () => {
  it("skips escaped percent signs", () => {
    expect(commentStart("a \\% b % c")).toBe(7);
    expect(commentStart("a \\\\% c")).toBe(4);
    expect(commentStart("none")).toBe(-1);
  });
});

describe("scanLabels", () => {
  it("lists labels once each, ignoring commented ones", () => {
    const text = "\\label{fig:a}\n\\label{ eq:b }\n% \\label{old}\n\\label{fig:a}";
    expect(scanLabels(text)).toEqual(["fig:a", "eq:b"]);
  });
});

describe("scanDefinitions", () => {
  it("reads \\newcommand and friends with their argument counts", () => {
    const text = [
      "\\newcommand{\\R}{\\mathbb{R}}",
      "\\newcommand\\norm[1]{\\lVert #1 \\rVert}",
      "\\renewcommand*{\\vec}[2][x]{#1_#2}",
      "\\providecommand{\\half}{\\frac12}",
      "\\DeclareMathOperator*{\\argmax}{arg\\,max}",
      "\\def\\pair#1#2{(#1,#2)}",
      "% \\newcommand{\\hidden}{}",
      "\\newenvironment{note}{\\begin{quote}}{\\end{quote}}",
      "\\newtheorem{conjecture}{Conjecture}",
    ].join("\n");
    const { commands, environments } = scanDefinitions(text);
    expect(commands).toEqual([
      { name: "R", args: 0, optional: false },
      { name: "norm", args: 1, optional: false },
      { name: "vec", args: 1, optional: true },
      { name: "half", args: 0, optional: false },
      { name: "argmax", args: 0, optional: false },
      { name: "pair", args: 2, optional: false },
    ]);
    expect(environments).toEqual(["note", "conjecture"]);
  });
});

describe("scanBib", () => {
  it("reads keys with author, year and title", () => {
    const bib = `
@string{tug = "TeX Users Group"}
@book{knuth84,
  author = {Knuth, Donald E.},
  title  = {The {\\TeX}book},
  year   = 1984,
  publisher = {Addison-Wesley}
}
@Article{ lamport94 ,
  author = "Leslie Lamport and Frank Mittelbach and Michel Goossens",
  title = {{LaTeX}: A Document Preparation System},
  date = {1994-01-01},
}
@comment{ignored, nothing}
@misc(paren2020, author = {Doe, Jane and Roe, Rick}, title = {Parens})
@broken{nokey}
`;
    expect(scanBib(bib)).toEqual([
      { key: "knuth84", type: "book", author: "Knuth", year: "1984", title: "The \\TeXbook" },
      { key: "lamport94", type: "article", author: "Lamport et al.", year: "1994", title: "LaTeX: A Document Preparation System" },
      { key: "paren2020", type: "misc", author: "Doe & Roe", year: "", title: "Parens" },
    ]);
  });

  it("shortens author lists", () => {
    expect(shortAuthors("Donald Knuth")).toBe("Knuth");
    expect(shortAuthors("")).toBe("");
  });
});

describe("snippets", () => {
  it("turns catalogue arguments into tab stops", () => {
    expect(commandSnippet("frac", "{num}{den}")).toBe("\\frac{${num}}{${den}}");
    expect(commandSnippet("section", "{title}")).toBe("\\section{${title}}");
    expect(commandSnippet("alpha", "")).toBe("\\alpha");
  });

  it("gives project commands one empty stop per argument", () => {
    expect(definedSnippet({ name: "norm", args: 1, optional: false })).toBe("\\norm{${}}");
    expect(definedSnippet({ name: "R", args: 0, optional: false })).toBe("\\R");
  });
});

describe("catalogue", () => {
  it("has the commands the card names, each with a description", () => {
    const names = new Set(CATALOGUE_COMMANDS.map((c) => c.name));
    for (const name of ["begin", "frac", "section", "textbf", "includegraphics", "href", "citep", "parencite", "alpha", "sum"]) {
      expect(names.has(name)).toBe(true);
    }
    for (const command of CATALOGUE_COMMANDS) {
      expect(command.name).toMatch(/^[a-zA-Z]+\*?$/);
      expect(command.detail).not.toBe("");
    }
  });

  it("has full templates for the common environments", () => {
    const templated = CATALOGUE_ENVIRONMENTS.filter((e) => e.template).map((e) => e.name);
    expect(templated).toEqual(expect.arrayContaining(["figure", "table", "equation", "align", "itemize", "enumerate"]));
  });
});
