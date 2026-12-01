import { describe, expect, it } from "vitest";
import { basename, folderHint, isInside, nestingConflict, ownerOf, parseSession, relativeTo } from "./project";

describe("paths", () => {
  it("takes the last part of a path", () => {
    expect(basename("/a/b/main.tex")).toBe("main.tex");
    expect(basename("/a/thesis/")).toBe("thesis");
  });

  it("shows a path relative to the open folder only when it's inside it", () => {
    expect(relativeTo("/p", "/p/ch/intro.tex")).toBe("ch/intro.tex");
    expect(relativeTo("/p", "/pq/x.tex")).toBe("/pq/x.tex");
    expect(relativeTo(null, "/p/x.tex")).toBe("/p/x.tex");
  });
});

describe("projects", () => {
  it("knows what's inside a folder, not its siblings", () => {
    expect(isInside("/p", "/p/a.tex")).toBe(true);
    expect(isInside("/p", "/p")).toBe(true);
    expect(isInside("/p/", "/p/a.tex")).toBe(true);
    expect(isInside("/p", "/p2/a.tex")).toBe(false);
  });

  it("gives a file to the deepest project holding it, or none", () => {
    const roots = ["/papers", "/papers/thesis", "/talks"];
    expect(ownerOf(roots, "/papers/thesis/ch/one.tex")).toBe("/papers/thesis");
    expect(ownerOf(roots, "/papers/notes.tex")).toBe("/papers");
    expect(ownerOf(roots, "/tmp/x.tex")).toBeNull();
  });

  it("refuses a folder inside an open project, or one holding an open project", () => {
    const roots = ["/papers/thesis", "/talks"];
    expect(nestingConflict(roots, "/papers/thesis/chapters")).toEqual({ kind: "inside", root: "/papers/thesis" });
    expect(nestingConflict(roots, "/papers")).toEqual({ kind: "contains", root: "/papers/thesis" });
    expect(nestingConflict(roots, "/papers/talk")).toBeNull();
    expect(nestingConflict(roots, "/talks")).toBeNull();
  });

  it("shows a loose file's folder with home shortened", () => {
    expect(folderHint("/Users/me/Desktop/notes.tex")).toBe("~/Desktop");
    expect(folderHint("/tmp/x.tex")).toBe("/tmp");
  });
});

describe("parseSession", () => {
  it("reads a saved session and drops bad entries", () => {
    expect(
      parseSession({
        version: 2,
        projects: [{ root: "/p", collapsed: true }, { root: "/q" }, { root: 3 }, { root: "/p" }],
        tabs: ["/p/a.tex", 3],
        active: "/p/a.tex",
      }),
    ).toEqual({
      version: 2,
      projects: [
        { root: "/p", collapsed: true },
        { root: "/q", collapsed: false },
      ],
      tabs: ["/p/a.tex"],
      active: "/p/a.tex",
    });
  });

  it("reads a one-project session from before several projects shared a window", () => {
    expect(parseSession({ version: 1, project: "/p", tabs: ["/p/a.tex"], active: null })).toEqual({
      version: 2,
      projects: [{ root: "/p", collapsed: false }],
      tabs: ["/p/a.tex"],
      active: null,
    });
    expect(parseSession({ version: 1, project: null, tabs: [], active: null })?.projects).toEqual([]);
  });

  it("rejects anything else", () => {
    expect(parseSession(null)).toBeNull();
    expect(parseSession({ version: 3, tabs: [] })).toBeNull();
    expect(parseSession({ version: 2, tabs: [] })).toBeNull();
    expect(parseSession({ version: 1 })).toBeNull();
  });
});
