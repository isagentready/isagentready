/**
 * Imports the front matter of an MDX file without its body: `import.meta.glob("*.mdx", { query:
 * "?frontmatter" })`. The blog list needs the metadata of each post in the browser bundle, and an
 * import of the MDX module would put every post body into that bundle.
 *
 * The front matter of a post has one `key: <JSON value>` line for each field, which is also valid
 * YAML. `scripts/convert-blog.exs` writes it in this form.
 */
import { readFile } from "node:fs/promises";
import { createProcessor } from "@mdx-js/mdx";
import remarkFrontmatter from "remark-frontmatter";
import type { Plugin } from "vite-plus";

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

const italicNames: ReadonlySet<unknown> = new Set(["em", "i"]);

/** The value of a field of an object, or undefined when the value is not an object. */
const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null && key in value
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;

/**
 * Each object in the tree, in document order. The `data.estree` field of an MDX expression or
 * export holds JavaScript that is not in `children`, so the walk visits each nested object.
 */
const objectsOf = (node: unknown): ReadonlyArray<object> =>
  typeof node === "object" && node !== null
    ? [node, ...Object.values(node).flatMap(objectsOf)]
    : [];

/** An alias value: an element name as a string, or a reference to another constant. */
type AliasTarget = { readonly kind: "element" | "reference"; readonly name: string };

/** An element target for a string, else no target. */
const elementTarget = (value: unknown): ReadonlyArray<AliasTarget> =>
  typeof value === "string" ? [{ kind: "element", name: value }] : [];

/** The text of a template literal without expressions, for example `` `em` ``. */
const templateText = (init: unknown): unknown => {
  const quasis = field(init, "quasis");
  return Array.isArray(quasis) && quasis.length === 1
    ? field(field(quasis[0], "value"), "cooked")
    : undefined;
};

/** The targets of the two fields of an expression with two branches. */
const branchTargets =
  (first: string, second: string) =>
  (init: unknown): ReadonlyArray<AliasTarget> => [
    ...aliasTargets(field(init, first)),
    ...aliasTargets(field(init, second)),
  ];

/** The alias targets of each initializer type. Another type gives no target. */
const targetReaders: ReadonlyMap<unknown, (init: unknown) => ReadonlyArray<AliasTarget>> = new Map<
  unknown,
  (init: unknown) => ReadonlyArray<AliasTarget>
>([
  ["Literal", (init) => elementTarget(field(init, "value"))],
  ["TemplateLiteral", (init) => elementTarget(templateText(init))],
  [
    "Identifier",
    (init) => {
      const name = field(init, "name");
      return typeof name === "string" ? [{ kind: "reference", name }] : [];
    },
  ],
  ["ConditionalExpression", branchTargets("consequent", "alternate")],
  ["LogicalExpression", branchTargets("left", "right")],
]);

/**
 * The values that a constant initializer can have. A conditional or logical expression gives
 * each branch, because the check errs toward true.
 */
const aliasTargets = (init: unknown): ReadonlyArray<AliasTarget> =>
  targetReaders.get(field(init, "type"))?.(init) ?? [];

/**
 * The `const` declarations at the top level of a JavaScript program. A `let` or `var` value can
 * change before the post body renders, so it does not count. MDX puts each `export` and
 * `import` of a post into one module scope. A declaration in a function body is not visible to the
 * post body, so it does not count.
 */
const moduleDeclarators = (node: object): ReadonlyArray<unknown> => {
  const body = field(node, "body");
  return field(node, "type") === "Program" && Array.isArray(body)
    ? body.flatMap((statement: unknown) => {
        const declaration =
          field(statement, "type") === "ExportNamedDeclaration"
            ? field(statement, "declaration")
            : statement;
        const declarators = field(declaration, "declarations");
        return field(declaration, "type") === "VariableDeclaration" &&
          field(declaration, "kind") === "const" &&
          Array.isArray(declarators)
          ? declarators
          : [];
      })
    : [];
};

/**
 * The names of the module constants that hold `"em"` or `"i"`, directly or through another
 * constant, for example `export const Tag = "em"`.
 */
const italicAliases = (objects: ReadonlyArray<object>): ReadonlySet<unknown> => {
  const declarations = objects.flatMap(moduleDeclarators).flatMap((declarator) => {
    const name = field(field(declarator, "id"), "name");
    return typeof name === "string"
      ? [{ name, targets: aliasTargets(field(declarator, "init")) }]
      : [];
  });
  const aliases = new Set<unknown>();
  const isItalicTarget = (target: AliasTarget): boolean =>
    target.kind === "element" ? italicNames.has(target.name) : aliases.has(target.name);
  let added = true;
  while (added) {
    const next = declarations.filter(
      (declaration) => !aliases.has(declaration.name) && declaration.targets.some(isItalicTarget),
    );
    next.forEach((declaration) => aliases.add(declaration.name));
    added = next.length > 0;
  }
  return aliases;
};

/**
 * True when a JSX element name renders `em` or `i`. As in React, a name with a lowercase first
 * letter is an HTML element, and another name refers to a variable.
 */
const rendersItalic = (name: unknown, aliases: ReadonlySet<unknown>): boolean =>
  typeof name === "string" && /^[a-z]/.test(name) ? italicNames.has(name) : aliases.has(name);

/**
 * True for Markdown emphasis, for an MDX element that renders `em` or `i`, and for such a JSX
 * element in the JavaScript syntax tree of an MDX expression or attribute. A string value never
 * counts.
 */
const isItalic = (node: object, aliases: ReadonlySet<unknown>): boolean => {
  const type = field(node, "type");
  const elementName = field(field(node, "openingElement"), "name");
  return (
    type === "emphasis" ||
    ((type === "mdxJsxTextElement" || type === "mdxJsxFlowElement") &&
      rendersItalic(field(node, "name"), aliases)) ||
    (type === "JSXElement" &&
      field(elementName, "type") === "JSXIdentifier" &&
      rendersItalic(field(elementName, "name"), aliases))
  );
};

const mdxParser = createProcessor({ remarkPlugins: [remarkFrontmatter] });

/**
 * True when the body of a post can render italic text: Markdown emphasis, or an `<em>` or `<i>`
 * element, also through a module constant such as `export const Tag = "em"`. The blog post page
 * preloads the italic body font only for such a post.
 *
 * The check reads the MDX syntax tree and does not render the post. Front matter, code and string
 * values do not count. JSX in an expression or an attribute counts, also in a branch that does not
 * render, and Markdown emphasis counts also in a component that drops its children. Such an error
 * adds one unused preload. A missed preload causes a late font swap, so the check errs toward true.
 */
export const usesItalic = (source: string): boolean => {
  const objects = objectsOf(mdxParser.parse(source));
  const aliases = italicAliases(objects);
  return objects.some((node) => isItalic(node, aliases));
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
