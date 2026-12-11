/** Builds the stylesheet of the design system with Tailwind, for the tests of the built CSS. */
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { build, type Rolldown } from "vite-plus";

/** The source of the stylesheet. */
export const stylesheetEntry = path.join(import.meta.dirname, "../src/styles/app.css");

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

/** Builds the stylesheet without minification and returns the CSS. Lightning CSS still shortens values. */
export const buildCss = async (): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    plugins: [tailwindcss()],
    build: {
      write: false,
      minify: false,
      cssMinify: false,
      rollupOptions: { input: stylesheetEntry },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .filter(isOutput)
    .flatMap((output) => output.output)
    .map((file) => (file.type === "asset" && typeof file.source === "string" ? file.source : ""))
    .join("\n");
};
