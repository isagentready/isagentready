/**
 * The Tailwind plugin of the Phosphor icons: the `ph-<name>` classes for each weight. An icon is
 * a CSS mask of its SVG in the current color. A port of the Phoenix `vendor/phosphoricons.js`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import plugin from "tailwindcss/plugin";

/** The asset folder of `@phosphor-icons/core`, from one of its exported SVG files. */
const iconsDir = path.resolve(
  path.dirname(createRequire(import.meta.url).resolve("@phosphor-icons/core/regular/acorn.svg")),
  "..",
);

/** The class suffix, the asset folder and the file name suffix of each weight. */
const weights: ReadonlyArray<readonly [string, string, string]> = [
  ["", "regular", ""],
  ["-thin", "thin", "-thin"],
  ["-light", "light", "-light"],
  ["-bold", "bold", "-bold"],
  ["-fill", "fill", "-fill"],
  ["-duotone", "duotone", "-duotone"],
];

/** The class name of an icon file: the file name without the weight suffix, with the class suffix. */
const className = (file: string, suffix: string, fileSuffix: string): string => {
  const base = path.basename(file, ".svg");
  const name =
    fileSuffix !== "" && base.endsWith(fileSuffix) ? base.slice(0, -fileSuffix.length) : base;
  return `${name}${suffix}`;
};

/** The SVG files of one weight, by class name. */
const weightIcons = ([suffix, folder, fileSuffix]: readonly [
  string,
  string,
  string,
]): ReadonlyArray<readonly [string, string]> => {
  const folderPath = path.join(iconsDir, folder);
  const files = existsSync(folderPath) ? readdirSync(folderPath) : [];
  return files.map((file) => [className(file, suffix, fileSuffix), path.join(folderPath, file)]);
};

/** The SVG file of each icon class name. */
const icons = (): ReadonlyMap<string, string> => new Map(weights.flatMap(weightIcons));

/** The characters that a double quoted `url()` with an SVG cannot hold as they are. */
const urlEscapes: ReadonlyArray<readonly [string, string]> = [
  ["%", "%25"],
  ["#", "%23"],
  ["<", "%3C"],
  [">", "%3E"],
  ['"', "'"],
];

/** The data URI of an SVG file. Each other character stays as it is, so the stylesheet stays small. */
const dataUri = (file: string): string => {
  const svg = readFileSync(file, "utf8").replaceAll(/\r?\n|\r/g, "");
  return `data:image/svg+xml,${urlEscapes.reduce(
    (text, [character, escaped]) => text.replaceAll(character, escaped),
    svg,
  )}`;
};

/** Each class only names its icon. The shared icon rule in `app.css` paints `--ph-icon`. */
export default plugin((api) => {
  const files = icons();
  api.matchComponents(
    { ph: (name) => ({ "--ph-icon": `url("${dataUri(files.get(name) ?? "")}")` }) },
    { values: Object.fromEntries([...files.keys()].map((name) => [name, name])) },
  );
});
