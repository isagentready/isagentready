/** Builds the stylesheet of the design system with Tailwind, for the tests of the built CSS. */
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { build, type Rolldown } from "vite-plus";

/** The source of the stylesheet. */
export const stylesheetEntry = path.join(import.meta.dirname, "../src/styles/app.css");

/** The stylesheet of the site. It imports the design system and scans the pages of the site. */
export const siteStylesheetEntry = path.join(
  import.meta.dirname,
  "../../../apps/web/src/styles.css",
);

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

/**
 * Builds a stylesheet without minification and returns the CSS. Lightning CSS still shortens values.
 * The default is the stylesheet of the design system.
 */
export const buildCss = async (entry: string = stylesheetEntry): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [tailwindcss()],
    build: {
      write: false,
      minify: false,
      cssMinify: false,
      rollupOptions: { input: entry },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .filter(isOutput)
    .flatMap((output) => output.output)
    .map((file) => (file.type === "asset" && typeof file.source === "string" ? file.source : ""))
    .join("\n");
};
