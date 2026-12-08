/**
 * Runs the production build of the web app without a deploy, and checks that the client output
 * contains each static file of `static-files.ts` and each self-hosted font file of the design system
 * (`packages/ui/src/styles/fonts/`) with the same bytes:
 *
 *     node apps/web/scripts/build-check.ts
 *
 * Alchemy adds the Cloudflare Vite plugin to the build at deploy time. That plugin resolves the
 * `cloudflare:*` modules of the runtime. This script keeps those modules external instead, so the
 * rest of the server build is the same. The output goes to `apps/web/dist`.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBuilder } from "vite-plus";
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

// Vite names a font asset `<name>-<hash>.woff2`. Each font asset must have the bytes of one source
// font, and each source font must be there, so no other font reaches the site.
const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const fontRoot = join(app, "../../packages/ui/src/styles/fonts");
const sourceFonts = readdirSync(fontRoot, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".woff2"))
  .map((file) => ({
    name: file.split("/").at(-1) ?? file,
    sha256: sha256Hex(readFileSync(join(fontRoot, file))),
  }));
const assets = join(client, "assets");
const fontAssets = readdirSync(assets).filter((file) => /\.(woff2?|ttf|otf)$/.test(file));
const fonts = sourceFonts.map((font) => {
  const asset = fontAssets.find(
    (file) =>
      file.startsWith(`${font.name.replace(".woff2", "")}-`) &&
      sha256Hex(readFileSync(join(assets, file))) === font.sha256,
  );
  return { font: font.name, asset };
});
const unknownAssets = fontAssets.filter((file) => !fonts.some((entry) => entry.asset === file));
console.log(
  [
    ...fonts.map(({ font, asset }) =>
      asset === undefined
        ? `missing ${font} with the bytes of the source file`
        : `present dist/client/assets/${asset}`,
    ),
    ...unknownAssets.map((file) => `unexpected dist/client/assets/${file}`),
  ].join("\n"),
);
const fontsMatch = fonts.every(({ asset }) => asset !== undefined) && unknownAssets.length === 0;
process.exitCode = missing.length === 0 && fontsMatch ? 0 : 1;
