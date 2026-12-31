import { describe, expect, it } from "vitest";
import { detectIndentUnit, indentColumn, isBlankOrComment, leadingClosers, lineShape, openVerbatim } from "./indent";

describe("lineShape", () => {
  it("opens a level after \\begin and closes one at \\end", () => {
    expect(lineShape("\\begin{itemize}")).toEqual({ leading: 0, opens: 1 });
    expect(lineShape("\\begin{figure}[htbp]")).toEqual({ leading: 0, opens: 1 });
    expect(lineShape("\\end{itemize}")).toEqual({ leading: 1, opens: 0 });
    expect(lineShape("\\begin{a}\\end{a}")).toEqual({ leading: 0, opens: 0 });
  });

  it("leaves document's body flat", () => {
    expect(lineShape("\\begin{document}").opens).toBe(0);
    expect(lineShape("\\end{document}")).toEqual({ leading: 0, opens: 0 });
  });

  it("counts open braces and display math, not escaped ones", () => {
    expect(lineShape("\\newcommand{\\x}{%").opens).toBe(1);
    expect(lineShape("\\[").opens).toBe(1);
    expect(lineShape("\\]")).toEqual({ leading: 1, opens: 0 });
    expect(lineShape("a \\{ b").opens).toBe(0);
    expect(lineShape("text} more")).toEqual({ leading: 0, opens: -1 });
    expect(lineShape("\\\\[2pt]").opens).toBe(0);
  });

  it("counts square brackets only at the line's end or start", () => {
    expect(lineShape("\\begin{tikzpicture}[").opens).toBe(2);
    expect(lineShape("  scale=2]").opens).toBe(-1);
    expect(lineShape("on $[0,1)$ we have").opens).toBe(0);
    expect(lineShape("and $(0,1]$ too").opens).toBe(0);
  });

  it("ignores comments", () => {
    expect(lineShape("x % \\begin{a} {").opens).toBe(0);
  });
});

describe("leadingClosers", () => {
  it("counts closers at the start, including an \\end still being typed", () => {
    expect(leadingClosers("\\end{a}")).toBe(1);
    expect(leadingClosers("} \\end{b} text")).toBe(2);
    expect(leadingClosers("\\end{ite")).toBe(1);
    expect(leadingClosers("\\end{document}")).toBe(0);
    expect(leadingClosers("\\item x")).toBe(0);
    expect(leadingClosers("\\endinput")).toBe(0);
  });
});

describe("indentColumn", () => {
  it("indents after an opener and keeps the level elsewhere", () => {
    expect(indentColumn("\\begin{itemize}", 0, "", 2)).toBe(2);
    expect(indentColumn("  \\item a", 2, "", 2)).toBe(2);
    expect(indentColumn("\\begin{document}", 0, "", 4)).toBe(0);
  });

  it("brings a closing line back to its opener's level", () => {
    expect(indentColumn("    \\item b", 4, "\\end{itemize}", 2)).toBe(2);
    expect(indentColumn("\\begin{x}", 0, "\\end{x}", 2)).toBe(0);
    expect(indentColumn("  a", 2, "}", 2)).toBe(0);
  });

  it("starts at zero with nothing above", () => {
    expect(indentColumn(null, 0, "x", 2)).toBe(0);
  });
});

describe("openVerbatim", () => {
  it("finds the verbatim-like environment the text ends inside", () => {
    expect(openVerbatim("\\begin{verbatim}\n\\begin{x}")).toBe("verbatim");
    expect(openVerbatim("\\begin{lstlisting}\na\n\\end{lstlisting}\n")).toBeNull();
    expect(openVerbatim("\\begin{minted}{python}\n")).toBe("minted");
    expect(openVerbatim("\\begin{itemize}")).toBeNull();
  });
});

describe("detectIndentUnit", () => {
  it("follows the file", () => {
    expect(detectIndentUnit("a\n\tb\n\t\tc")).toBe("\t");
    expect(detectIndentUnit("a\n    b\n        c")).toBe("    ");
    expect(detectIndentUnit("a\n  b\n    c")).toBe("  ");
    expect(detectIndentUnit("no indent at all")).toBe("  ");
  });
});

describe("isBlankOrComment", () => {
  it("spots lines without code", () => {
    expect(isBlankOrComment("   ")).toBe(true);
    expect(isBlankOrComment("  % note")).toBe(true);
    expect(isBlankOrComment("50\\% x")).toBe(false);
  });
});
