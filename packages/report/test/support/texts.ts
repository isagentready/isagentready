/**
 * The message catalogs of `packages/i18n/catalog` as `ReportTexts`. The
 * Worker builds the same lookup from the same files.
 */
import * as Arr from "effect/Array";
import defaultCatalog from "../../../i18n/catalog/default.json";
import methodologyCatalog from "../../../i18n/catalog/methodology.json";
import scannerCatalog from "../../../i18n/catalog/scanner.json";
import type { ReportTexts, TextDomain } from "../../src/build.ts";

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
    Arr.flatMap(file.messages, (message) =>
      message.context === null ? [[message.msgid, message.translations] as const] : [],
    ),
  );

const domains: ReadonlyMap<TextDomain, Index> = new Map([
  ["default", index(defaultCatalog)],
  ["methodology", index(methodologyCatalog)],
  ["scanner", index(scannerCatalog)],
]);

export const catalogTexts: ReportTexts = {
  lookup: (domain, locale, msgid) => domains.get(domain)?.get(msgid)?.[locale]?.[0],
};
