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

export default plugin((api) => {
  const files = icons();
  api.matchComponents(
    {
      ph: (name) => {
        const content = encodeURIComponent(
          readFileSync(files.get(name) ?? "", "utf8").replaceAll(/\r?\n|\r/g, ""),
        );
        return {
          [`--ph-${name}`]: `url('data:image/svg+xml;utf8,${content}')`,
          "-webkit-mask": `var(--ph-${name})`,
          mask: `var(--ph-${name})`,
          "mask-repeat": "no-repeat",
          "background-color": "currentColor",
          "vertical-align": "middle",
          display: "inline-block",
          width: String(api.theme("spacing.6")),
          height: String(api.theme("spacing.6")),
          // A forced colors mode resets the background to the page color, and the mask then
          // shows nothing. The icon keeps its own paint in the system color that the browser
          // gives the text around it: `CanvasText` in text, `LinkText` in a link or a summary,
          // `ButtonText` in a form control and `GrayText` in a disabled control or next to it
          // (the caret of a disabled select is a sibling of the select). The author color
          // does not apply, because it can match the forced background. A class such as `.btn`
          // does not change the system color of the text, so no rule uses a class.
          "@media (forced-colors: active)": {
            "forced-color-adjust": "none",
            color: "CanvasText !important",
            ":where(:any-link, summary) &": { color: "LinkText !important" },
            ":where(button, input, select, textarea) &": { color: "ButtonText !important" },
            ":where(:disabled, :disabled ~ *) &": { color: "GrayText !important" },
          },
        };
      },
    },
    { values: Object.fromEntries([...files.keys()].map((name) => [name, name])) },
  );
});
