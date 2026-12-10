/**
 * Imports the front matter of an MDX file without its body: `import.meta.glob("*.mdx", { query:
 * "?frontmatter" })`. The blog list needs the metadata of each post in the browser bundle, and an
 * import of the MDX module would put every post body into that bundle.
 *
 * The front matter of a post has one `key: <JSON value>` line for each field, which is also valid
 * YAML. `scripts/convert-blog.exs` writes it in this form.
 */
import { readFile } from "node:fs/promises";
import type { Plugin } from "vite-plus";
import { usesItalic } from "./italic-usage.ts";

/** The front matter of a file as an object. A line that is not `key: <JSON value>` is skipped. */
export const parseFrontMatter = (source: string): Readonly<Record<string, unknown>> => {
  const block = /^---\n([\s\S]*?)\n---\n/.exec(source)?.[1] ?? "";
  return Object.fromEntries(
    block.split("\n").flatMap((line) => {
      const match = /^([A-Za-z][A-Za-z0-9]*): (.*)$/.exec(line);
      return match === null ? [] : [[match[1], JSON.parse(match[2] ?? "null")]];
    }),
  );
};

const prefix = "\0isagentready-front-matter:";

/**
 * The plugin maps `<file>.mdx?frontmatter` to a virtual module. The MDX plugin skips a virtual
 * module, so it does not compile the generated JavaScript as MDX.
 */
export const frontMatterPlugin = (): Plugin => ({
  name: "isagentready-front-matter",
  enforce: "pre",
  resolveId: async function (source, importer) {
    const [path = "", query = ""] = source.split("?", 2);
    if (!path.endsWith(".mdx") || !new URLSearchParams(query).has("frontmatter")) {
      return null;
    }
    const resolved = await this.resolve(path, importer, { skipSelf: true });
    return resolved === null ? null : `${prefix}${resolved.id}`;
  },
  load: async (id) => {
    if (!id.startsWith(prefix)) {
      return null;
    }
    const source = await readFile(id.slice(prefix.length), "utf8");
    return `export default ${JSON.stringify({ ...parseFrontMatter(source), usesItalic: usesItalic(source) })};`;
  },
});
