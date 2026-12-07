/**
 * Writes `packages/rendering/src/font-data.ts` from the font files. It lives outside the package,
 * because the package does no I/O. The Worker then needs no module rule for font files, and the
 * unit tests read the same bytes.
 *
 * The output holds Clash Display, so Git ignores it: the ITF Free Font License does not allow
 * redistribution. Run `ensureClashDisplay` first, so that the cache holds the pinned files.
 * `packages/rendering/test/font-data.test.ts` fails when a font file and the module differ.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { FONT_FILES } from "../../packages/rendering/scripts/font-files.ts";
import { CLASH_DISPLAY_DIRECTORY } from "../fonts/clash-display.ts";

const root = new URL("../../packages/rendering/", import.meta.url);
const output = new URL("src/font-data.ts", root);

const fontPath = (file: (typeof FONT_FILES)[number]): string | URL =>
  file.source === "cache"
    ? `${CLASH_DISPLAY_DIRECTORY}${file.name}`
    : new URL(`fonts/${file.name}`, root);

const fontDataSource = (): string => {
  const entries = FONT_FILES.map(
    (file) =>
      `  ${JSON.stringify(file.name)}: ${JSON.stringify(readFileSync(fontPath(file)).toString("base64"))},`,
  );
  return `/**
 * The bundled fonts as base64. Written by \`tooling/rendering/font-data.ts\`; do not edit.
 * Git ignores this file, because it holds Clash Display. Licences: \`fonts/README.md\`.
 */
export const FONT_BASE64: Readonly<Record<string, string>> = {
${entries.join("\n")}
};
`;
};

/**
 * Writes the module when it is absent or differs from the font files. It writes nothing when the
 * module is current, so a file watcher sees no change.
 */
export const writeFontData = (): "written" | "current" => {
  const source = fontDataSource();
  if (existsSync(output) && readFileSync(output, "utf8") === source) {
    return "current";
  }
  writeFileSync(output, source);
  return "written";
};
