/**
 * Compiles `catalog/*.json` to typed message functions in `src/paraglide`.
 * `bundles.ts` describes the conversion rules.
 */
import nodeFs from "node:fs/promises";
import path from "node:path";
import { compileCatalog, writeOutput } from "@inlang/paraglide-js";
import { domains } from "../src/message-id.ts";
import { toBundle } from "./bundles.ts";
import { locales, parseCatalog } from "./catalog.ts";

const packageRoot = path.resolve(import.meta.dirname, "..");
const outdir = path.join(packageRoot, "src/paraglide");

const readCatalog = async (domain: string): Promise<unknown> =>
  JSON.parse(await nodeFs.readFile(path.join(packageRoot, "catalog", `${domain}.json`), "utf8"));

const compile = async (): Promise<string | null> => {
  const catalogs = (await Promise.all(domains.map(readCatalog))).map(parseCatalog);
  const errors = catalogs.filter((catalog) => typeof catalog === "string");
  if (errors.length > 0) {
    return errors.join("\n");
  }
  const bundles = catalogs.flatMap((catalog) =>
    typeof catalog === "string" ? [] : catalog.messages.map(toBundle),
  );
  const output = await compileCatalog({
    catalog: { settings: { baseLocale: "en", locales: [...locales] }, bundles },
    compilerOptions: {
      emitTsDeclarations: true,
      emitReadme: false,
      emitPrettierIgnore: false,
      strategy: ["custom-path", "baseLocale"],
      isServer: "import.meta.env?.SSR ?? typeof window === 'undefined'",
    },
  });
  await writeOutput({ directory: outdir, output, fs: nodeFs });
  process.stdout.write(
    `Compiled ${bundles.length} messages to ${path.relative(process.cwd(), outdir)}\n`,
  );
  return null;
};

const error = await compile();
if (error !== null) {
  process.stderr.write(`${error}\n`);
  process.exitCode = 1;
}
