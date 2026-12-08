import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";

const repoRoot = path.resolve(import.meta.dirname, "../../..");

// The site links each npm package to npmx.dev. The maintainer asked for this on 2026-12-08.
// Each folder of the two packages is read, so a new folder such as `.storybook` is checked too.
// Tests and build output are skipped: a test may name npmjs.com to check a scanned site.
const roots = ["apps/web", "packages/ui"];
const skippedFolders = new Set([
  "node_modules",
  "dist",
  ".output",
  ".tanstack",
  "storybook-static",
  "test",
]);
const binaryFile = /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|pdf)$/i;

const listFiles = (folder: string): ReadonlyArray<string> =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      return skippedFolders.has(entry.name) ? [] : listFiles(full);
    }
    return binaryFile.test(entry.name) ? [] : [full];
  });

const files = roots.flatMap((root) => listFiles(path.join(repoRoot, root)));

describe("npm package links", () => {
  it("reads each kind of file that can show a link to a reader", () => {
    const relative = files.map((file) => path.relative(repoRoot, file).split(path.sep).join("/"));
    expect(relative).toEqual(
      expect.arrayContaining([
        "apps/web/public/llms.txt",
        "apps/web/public/tools/discoverability-probe.mjs",
        "apps/web/src/routes/$locale/developers.tsx",
        "packages/ui/src/features/platform-install.tsx",
        "packages/ui/.storybook/preview.tsx",
      ]),
    );
    expect(relative.some((file) => file.startsWith("apps/web/content/blog/"))).toBe(true);
    expect(relative.some((file) => file.startsWith("packages/ui/stories/"))).toBe(true);
  });

  it("send a reader to npmx.dev, not to npmjs.com", () => {
    const offenders = files.flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) =>
          /npmjs\.com\/package\//.test(line)
            ? [`${path.relative(repoRoot, file)}:${index + 1}`]
            : [],
        ),
    );
    expect(offenders).toEqual([]);
  });

  it("link the packages of the site to their npmx.dev page", () => {
    const links = files.flatMap(
      (file) =>
        readFileSync(file, "utf8").match(/https:\/\/npmx\.dev\/package\/[^\s")'\]]+/g) ?? [],
    );
    expect(links).toEqual(
      expect.arrayContaining([
        "https://npmx.dev/package/isagentready",
        "https://npmx.dev/package/isagentready-mcp",
      ]),
    );
  });
});
