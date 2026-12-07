/**
 * No committed file outside `priv/static` may hold Clash Display (`committed-fonts.ts`). The test
 * reads the Git index. It finds a Clash Display file by its path, by a font file that is not on
 * the allow list, by its bytes (Git object ID), and as base64 (as in a `data:` URI).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, readSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { CLASH_DISPLAY_DIRECTORY, CLASH_DISPLAY_FILES } from "../clash-display.ts";
import {
  ALLOWED_FONT_OBJECTS,
  base64Signature,
  committedFontProblems,
  ELIXIR_COPY,
  hasFontSignature,
  type IndexEntry,
} from "../committed-fonts.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

const git = (
  args: ReadonlyArray<string>,
): { readonly status: number | null; readonly stdout: string } => {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: result.status, stdout: result.stdout };
};

/** The entries of the Git index: object ID and path. */
const indexEntries = (): ReadonlyArray<IndexEntry> =>
  git(["ls-files", "-z", "--stage"])
    .stdout.split("\0")
    .filter((line) => line.length > 0)
    .map((line) => {
      const [meta = "", path = ""] = line.split("\t");
      return { object: meta.split(" ")[1] ?? "", path };
    });

/** The first four bytes of a file of the working tree, or no bytes when the file is absent. */
const head = (path: string): Uint8Array => {
  const file = `${root}${path}`;
  if (!existsSync(file)) {
    return new Uint8Array();
  }
  const bytes = new Uint8Array(4);
  const descriptor = openSync(file, "r");
  const length = readSync(descriptor, bytes, 0, 4, 0);
  closeSync(descriptor);
  return bytes.subarray(0, length);
};

/** The Git object ID of a file with these bytes (`git hash-object`). */
const blobId = (bytes: Uint8Array): string =>
  createHash("sha1").update(`blob ${bytes.byteLength}\0`).update(bytes).digest("hex");

const cached = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(`${CLASH_DISPLAY_DIRECTORY}${name}`));

const fontBytes = (entries: ReadonlyArray<IndexEntry>): ReadonlyArray<Uint8Array> => [
  ...CLASH_DISPLAY_FILES.map((file) => cached(file.name)),
  ...entries
    .filter((entry) => entry.path.startsWith(ELIXIR_COPY) && /ClashDisplay/i.test(entry.path))
    .map((entry) => new Uint8Array(readFileSync(`${root}${entry.path}`))),
];

describe("committed files", () => {
  const entries = indexEntries();

  it("reads the Git index", () => {
    expect(entries.length).toBeGreaterThan(100);
    expect(entries.some((entry) => entry.path === "package.json")).toBe(true);
  });

  it("have no Clash Display path and no unlisted font file outside priv/static", () => {
    expect(committedFontProblems(entries, head)).toEqual([]);
  });

  it("have no copy of the Clash Display bytes outside priv/static", () => {
    const fonts = new Set(fontBytes(entries).map(blobId));
    expect(fonts.size).toBeGreaterThanOrEqual(CLASH_DISPLAY_FILES.length);
    expect(
      entries.filter((entry) => !entry.path.startsWith(ELIXIR_COPY) && fonts.has(entry.object)),
    ).toEqual([]);
  });

  it("have no base64 copy of a Clash Display file", () => {
    const signatures = fontBytes(entries).map(base64Signature);
    const search = git([
      "grep",
      "--cached",
      "-l",
      "-I",
      "-F",
      ...signatures.flatMap((signature) => ["-e", signature]),
    ]);
    // `git grep` exits with 1 when no file matches.
    expect(search.status).toBe(1);
    expect(search.stdout).toBe("");
  });
});

describe("committedFontProblems", () => {
  const bold = cached("ClashDisplay-Bold.woff2");
  const allowed = [...ALLOWED_FONT_OBJECTS.keys()][0] ?? "";
  const heads: Readonly<Record<string, Uint8Array>> = {
    "packages/ui/src/styles/fonts/display/heading.woff2": bold,
    "packages/ui/src/styles/fonts/display/heading.bin": bold,
    "packages/ui/src/styles/fonts/display/heading.otf": new TextEncoder().encode("OTTO"),
    "packages/ui/src/styles/fonts/dm-sans/DMSans-Variable.woff2": bold,
    "priv/static/fonts/clash-display/ClashDisplay-Bold.woff2": bold,
    "docs/notes.md": new TextEncoder().encode("# No"),
  };
  const find = (entries: ReadonlyArray<IndexEntry>): ReadonlyArray<string> =>
    committedFontProblems(entries, (path) => heads[path] ?? new Uint8Array());

  it("finds a font file under another name, also another weight or format", () => {
    expect(
      find([
        { object: blobId(bold), path: "packages/ui/src/styles/fonts/display/heading.woff2" },
        { object: "1".repeat(40), path: "packages/ui/src/styles/fonts/display/heading.bin" },
        { object: "2".repeat(40), path: "packages/ui/src/styles/fonts/display/heading.otf" },
      ]),
    ).toEqual([
      "packages/ui/src/styles/fonts/display/heading.woff2: a font file that ALLOWED_FONT_OBJECTS does not list",
      "packages/ui/src/styles/fonts/display/heading.bin: a font file that ALLOWED_FONT_OBJECTS does not list",
      "packages/ui/src/styles/fonts/display/heading.otf: a font file that ALLOWED_FONT_OBJECTS does not list",
    ]);
  });

  it("finds a path with the name Clash Display", () => {
    expect(
      find([
        { object: "3".repeat(40), path: "apps/web/public/fonts/clash-display/README.txt" },
        { object: "5".repeat(40), path: "tooling/fonts/clash-display.ts" },
      ]),
    ).toEqual(["apps/web/public/fonts/clash-display/README.txt: the path names Clash Display"]);
  });

  it("accepts a listed font, a file that is not a font, and the Elixir copy", () => {
    expect(
      find([
        { object: allowed, path: "packages/ui/src/styles/fonts/dm-sans/DMSans-Variable.woff2" },
        { object: "4".repeat(40), path: "docs/notes.md" },
        { object: blobId(bold), path: "priv/static/fonts/clash-display/ClashDisplay-Bold.woff2" },
      ]),
    ).toEqual([]);
  });

  it("knows the font signatures", () => {
    expect(hasFontSignature(bold)).toBe(true);
    expect(hasFontSignature(new Uint8Array([0, 1, 0, 0]))).toBe(true);
    expect(hasFontSignature(new TextEncoder().encode("PK\u0003\u0004"))).toBe(false);
  });

  it("gives a base64 signature that fits in a line of base64 that wraps at 60 characters", () => {
    const wrapped =
      Buffer.from(bold)
        .toString("base64")
        .match(/.{1,60}/g) ?? [];
    expect(wrapped[0]).toContain(base64Signature(bold));
  });
});
