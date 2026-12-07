/**
 * Runs the production build of the web app without a deploy, and checks that the client output
 * contains each static file of `static-files.ts` and the four Clash Display files with their pinned
 * SHA-256 (`tooling/fonts/clash-display.ts`):
 *
 *     node apps/web/scripts/build-check.ts
 *
 * Alchemy adds the Cloudflare Vite plugin to the build at deploy time. That plugin resolves the
 * `cloudflare:*` modules of the runtime. This script keeps those modules external instead, so the
 * rest of the server build is the same. The output goes to `apps/web/dist`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBuilder } from "vite-plus";
import { CLASH_DISPLAY_WEB_FILES, sha256Hex } from "../../../tooling/fonts/clash-display.ts";
import { staticFiles } from "./static-files.ts";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");

const builder = await createBuilder({
  root: app,
  configFile: join(app, "vite.config.ts"),
  environments: { ssr: { build: { rolldownOptions: { external: [/^cloudflare:/] } } } },
});
await builder.buildApp();

const client = join(app, "dist/client");
const missing = staticFiles.filter((file) => !existsSync(join(client, file)));
console.log(
  staticFiles
    .map((file) => `${missing.includes(file) ? "missing" : "present"} dist/client/${file}`)
    .join("\n"),
);

// Vite names a font asset `<name>-<hash>.woff2`. Each Clash Display asset must have the bytes of one
// pinned file, and each pinned file must be there, so no other font reaches the site.
const assets = join(client, "assets");
const clashAssets = readdirSync(assets).filter((file) => file.startsWith("ClashDisplay-"));
const clashFonts = CLASH_DISPLAY_WEB_FILES.map((font) => {
  const asset = clashAssets.find(
    (file) =>
      file.startsWith(`${font.name.replace(".woff2", "")}-`) &&
      sha256Hex(readFileSync(join(assets, file))) === font.sha256,
  );
  return { font: font.name, asset };
});
const unknownAssets = clashAssets.filter(
  (file) => !clashFonts.some((entry) => entry.asset === file),
);
console.log(
  [
    ...clashFonts.map(({ font, asset }) =>
      asset === undefined
        ? `missing ${font} with the pinned SHA-256`
        : `present dist/client/assets/${asset}`,
    ),
    ...unknownAssets.map((file) => `unexpected dist/client/assets/${file}`),
  ].join("\n"),
);
const fontsMatch =
  clashFonts.every(({ asset }) => asset !== undefined) && unknownAssets.length === 0;
process.exitCode = missing.length === 0 && fontsMatch ? 0 : 1;
