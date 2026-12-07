/**
 * Converts the Gettext catalogs in `priv/gettext` to `packages/i18n/catalog/<domain>.json`.
 *
 * The script does not touch `catalog/web.json`: that domain has no Gettext source.
 *
 * Run it again each time the Elixir catalogs change:
 *
 *     pnpm --filter @isagentready/i18n convert
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { gettextDomains, type GettextDomain } from "../src/message-id.ts";
import { type CatalogMessage, convertPo, parseCatalog } from "./catalog.ts";

const packageRoot = path.resolve(import.meta.dirname, "..");
const gettextRoot = path.resolve(packageRoot, "../../priv/gettext");
const catalogRoot = path.join(packageRoot, "catalog");

const readPo = (locale: string, domain: GettextDomain): Promise<string> =>
  readFile(path.join(gettextRoot, locale, "LC_MESSAGES", `${domain}.po`), "utf8");

/**
 * The messages of a domain that only the TypeScript stack uses (for example
 * the texts of methodology 2027-01). They have no Gettext source, so
 * `catalog/additions/<domain>.json` keeps them and each conversion adds them.
 */
const readAdditions = async (
  domain: GettextDomain,
): Promise<ReadonlyArray<CatalogMessage> | string> => {
  const file = path.join(catalogRoot, "additions", `${domain}.json`);
  const text = await readFile(file, "utf8").catch(() => null);
  if (text === null) {
    return [];
  }
  const parsed = parseCatalog(JSON.parse(text));
  return typeof parsed === "string" ? `${domain} additions: ${parsed}` : parsed.messages;
};

/** Converts one domain. Returns an error message, or null on success. */
const convertDomain = async (domain: GettextDomain): Promise<string | null> => {
  const catalog = convertPo(domain, {
    en: await readPo("en", domain),
    nl: await readPo("nl", domain),
  });
  if (typeof catalog === "string") {
    return catalog;
  }
  const additions = await readAdditions(domain);
  if (typeof additions === "string") {
    return additions;
  }
  const clash = additions.find((message) =>
    catalog.messages.some((known) => known.id === message.id),
  );
  if (clash !== undefined) {
    return `${domain}: the addition ${clash.id} also has a Gettext source`;
  }
  const merged = {
    ...catalog,
    messages: [...catalog.messages, ...additions].sort((left, right) =>
      left.id < right.id ? -1 : left.id > right.id ? 1 : 0,
    ),
  };
  await writeFile(path.join(catalogRoot, `${domain}.json`), `${JSON.stringify(merged, null, 2)}\n`);
  process.stdout.write(`${domain}: ${merged.messages.length} messages\n`);
  return null;
};

await mkdir(catalogRoot, { recursive: true });
const errors = (await Promise.all(gettextDomains.map(convertDomain))).filter(
  (error) => error !== null,
);
process.stderr.write(errors.map((error) => `${error}\n`).join(""));
process.exitCode = errors.length === 0 ? 0 : 1;
