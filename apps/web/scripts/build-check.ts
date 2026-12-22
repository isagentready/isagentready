/**
 * Runs the production build of the web app without a deploy, and checks that the client output
 * contains each static file of `static-files.ts` and each self-hosted font file of the design system
 * (`packages/ui/src/styles/fonts/`) with the same bytes. It also checks that no browser file contains
 * the schema modules or the runtime of Effect:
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

// The small data modules of Effect (`Option`, `String`, `Array`) are allowed. These modules bring the
// schema compiler or the fiber runtime to each visitor.
const heavyEffectModule =
  /\/node_modules\/effect\/(?:dist|src)\/(?:.*schema.*|Effect|internal\/effect)\.[jt]s$/i;
const heavyBrowserModules: Array<string> = [];

/** The rendered modules of a browser chunk. */
interface BrowserChunk {
  readonly fileName: string;
  readonly modules: Readonly<Record<string, { readonly renderedLength: number }>>;
}

const heavyModulesOf = ({ fileName, modules }: BrowserChunk): ReadonlyArray<string> =>
  Object.entries(modules)
    .filter(
      ([id, { renderedLength }]) =>
        renderedLength > 0 && heavyEffectModule.test(id.split("?")[0] ?? id),
    )
    .map(([id]) => `${fileName} contains ${id.split("/node_modules/").at(-1)}`);

const builder = await createBuilder({
  root: app,
  configFile: join(app, "vite.config.ts"),
  plugins: [
    {
      name: "isagentready:browser-effect-check",
      applyToEnvironment: (environment) => environment.config.consumer === "client",
      generateBundle(_options, bundle) {
        const chunks = Object.values(bundle).filter((output) => output.type === "chunk");
        heavyBrowserModules.push(...chunks.flatMap(heavyModulesOf));
      },
    },
  ],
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
console.log(
  heavyBrowserModules.length === 0
    ? "no schema module and no runtime of Effect in dist/client"
    : heavyBrowserModules.map((line) => `unexpected: dist/client/${line}`).join("\n"),
);
process.exitCode = missing.length === 0 && fontsMatch && heavyBrowserModules.length === 0 ? 0 : 1;
