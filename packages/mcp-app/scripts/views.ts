/**
 * Builds each view to one HTML string without dependencies: the bundled and
 * minified script, the minified style and a slot for the config of the Worker.
 * The strings go to `src/views.json`. The Worker then needs no bundle step for
 * browser code.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { CONFIG_SLOT } from "../src/config.ts";

const root = new URL("../", import.meta.url);
const output = new URL("src/views.json", root);

/** One entry file as one minified text. esbuild escapes a closing tag in a script or a style. */
export const bundle = (entry: string): string =>
  buildSync({
    entryPoints: [fileURLToPath(new URL(entry, root))],
    bundle: true,
    charset: "utf8",
    format: "iife",
    legalComments: "none",
    minify: true,
    target: "es2022",
    write: false,
  })
    .outputFiles.map((file) => file.text)
    .join("")
    .trim();

const scorecard = (): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
    <title>IsAgentReady</title>
    <style>${bundle("src/scorecard/style.css")}</style>
  </head>
  <body>
    <main id="card" class="card" aria-live="polite"></main>
    <script type="application/json" id="view-config">${CONFIG_SLOT}</script>
    <script>${bundle("src/scorecard/main.ts")}</script>
  </body>
</html>
`;

/** The app view. A favicon comes from the site, so its policy allows an image from an HTTPS origin. */
const app = (): string => {
  const logo = readFileSync(new URL("src/app/logo.svg", root), "utf8").trim();
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: https:">
    <title>IsAgentReady</title>
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(logo)}">
    <style>${bundle("src/app/style.css")}</style>
  </head>
  <body>
    <div id="app"></div>
    <script type="application/json" id="view-config">${CONFIG_SLOT}</script>
    <script>${bundle("src/app/main.ts")}</script>
  </body>
</html>
`;
};

/** The content of `src/views.json`. */
const viewsJson = (): string => `${JSON.stringify({ scorecard: scorecard(), app: app() })}\n`;

/** Writes the file when it is absent or old. A file watcher sees no change for a current file. */
export const writeViews = (): "written" | "current" => {
  const source = viewsJson();
  if (existsSync(output) && readFileSync(output, "utf8") === source) {
    return "current";
  }
  writeFileSync(output, source);
  return "written";
};
