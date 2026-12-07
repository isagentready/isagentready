/**
 * The converted Gettext catalogs (`catalog/*.json`) as one lookup: the
 * `msgstr` of an exact `msgid` without a context, or `undefined`. The
 * report builder of `packages/report` reads its texts through it.
 */
import defaultCatalog from "../catalog/default.json";
import methodologyCatalog from "../catalog/methodology.json";
import scannerCatalog from "../catalog/scanner.json";

/** The catalogs that the lookup reads. */
export type CatalogDomain = "default" | "methodology" | "scanner";

interface CatalogFile {
  readonly messages: ReadonlyArray<{
    readonly msgid: string;
    readonly context: string | null;
    readonly translations: Readonly<Record<string, ReadonlyArray<string>>>;
  }>;
}

type Index = ReadonlyMap<string, Readonly<Record<string, ReadonlyArray<string>>>>;

const index = (file: CatalogFile): Index =>
  new Map(
    file.messages
      .filter((message) => message.context === null)
      .map((message) => [message.msgid, message.translations] as const),
  );

const domains: ReadonlyMap<CatalogDomain, Index> = new Map([
  ["default", index(defaultCatalog)],
  ["methodology", index(methodologyCatalog)],
  ["scanner", index(scannerCatalog)],
]);

/** The first translation of `msgid` in `locale`, or `undefined`. */
export const catalogLookup = (
  domain: CatalogDomain,
  locale: string,
  msgid: string,
): string | undefined => domains.get(domain)?.get(msgid)?.[locale]?.[0];
