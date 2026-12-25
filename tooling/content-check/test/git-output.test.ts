import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { parseStagedEntries, scanPatchHistory, symlinkFinding } from "../src/git-output.ts";

// The test builds each forbidden value from parts, so that this file passes the rules itself.
const personalAddress = Arr.join(["person", "@private.org"], "");
const opReference = Arr.join(["op:", "//vault/item/FIELD"], "");

const patch = Arr.join(
  [
    "commit:1111111111111111111111111111111111111111",
    "",
    "diff --git a/docs/note.md b/docs/note.md",
    "--- a/docs/note.md",
    "+++ b/docs/note.md",
    "@@ -3,0 +4,2 @@",
    "+first line",
    `+mail ${personalAddress}`,
    "commit:2222222222222222222222222222222222222222",
    "",
    "diff --git a/docs/note.md b/docs/note.md",
    "--- a/docs/note.md",
    "+++ b/docs/note.md",
    "@@ -5 +4,0 @@",
    `-mail ${personalAddress}`,
    "diff --git a/docs/new.md b/docs/new.md",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/docs/new.md",
    "@@ -0,0 +1,2 @@",
    // An added line whose content starts with "++ " looks like a file header.
    `+++ ${opReference}`,
    "+plain",
    "diff --git a/docs/gone.md b/docs/gone.md",
    "deleted file mode 100644",
    "--- a/docs/gone.md",
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    `-${opReference}`,
  ],
  "\n",
);

describe("scanPatchHistory", () => {
  it("finds an address that a later commit removes, with the commit and the new line number", () => {
    const findings = scanPatchHistory(patch);
    expect(Arr.map(findings, (finding) => [finding.check, finding.path])).toEqual([
      ["email", "docs/note.md"],
      ["op-reference", "docs/new.md"],
    ]);
    expect(findings[0]?.detail).toMatch(/^commit 111111111111, line 5, column 6:/u);
    expect(findings[1]?.detail).toMatch(/^commit 222222222222, line 1:/u);
  });

  it("names no part of a rejected address", () => {
    const findings = scanPatchHistory(patch);
    expect(Arr.some(findings, (finding) => finding.check === "email")).toBe(true);
    for (const finding of findings) {
      expect(finding.detail).not.toContain("person");
      expect(finding.detail).not.toContain("private.org");
    }
  });
});

describe("scanPatchHistory with an unusual file header", () => {
  it("scans the lines of a quoted path and of a path without the b/ prefix", () => {
    const findings = scanPatchHistory(
      Arr.join(
        [
          "commit:3333333333333333333333333333333333333333",
          'diff --git "a/docs/tab\\tname.md" "b/docs/tab\\tname.md"',
          '+++ "b/docs/tab\\tname.md"',
          "@@ -0,0 +1 @@",
          `+${opReference}`,
          "diff --git x/odd.md y/odd.md",
          "+++ y/odd.md",
          "@@ -0,0 +1 @@",
          `+${opReference}`,
        ],
        "\n",
      ),
    );
    expect(Arr.map(findings, (finding) => finding.path)).toEqual([
      "docs/tab\\tname.md",
      "y/odd.md",
    ]);
  });
});

describe("parseStagedEntries and symlinkFinding", () => {
  it("reads the mode and the path, and turns only a symbolic link into a finding", () => {
    const entries = parseStagedEntries(
      Arr.join(
        ["100644 aaaa 0\tdocs/a b.md", "120000 bbbb 0\tlink", "100755 cccc 0\ttooling/run.sh", ""],
        "\0",
      ),
    );
    expect(entries).toEqual([
      { mode: "100644", path: "docs/a b.md" },
      { mode: "120000", path: "link" },
      { mode: "100755", path: "tooling/run.sh" },
    ]);
    expect(
      Arr.map(Arr.getSomes(Arr.map(entries, symlinkFinding)), (finding) => finding.path),
    ).toEqual(["link"]);
    expect(Option.isNone(symlinkFinding({ mode: "100644", path: "docs/a b.md" }))).toBe(true);
  });
});
