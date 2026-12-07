import { domains, messageId, type Domain } from "../src/message-id.ts";
import { parsePo, type PoEntry } from "./po.ts";

export const locales = ["en", "nl"] as const;

export type Locale = (typeof locales)[number];

export type CatalogMessage = {
  readonly id: string;
  readonly context: string | null;
  readonly msgid: string;
  readonly plural: string | null;
  /** The msgstr forms per locale. A locale without the entry has no key. */
  readonly translations: Partial<Record<Locale, ReadonlyArray<string>>>;
};

type Catalog = {
  readonly domain: Domain;
  readonly messages: ReadonlyArray<CatalogMessage>;
};

type CatalogResult =
  | { readonly ok: true; readonly catalog: Catalog }
  | { readonly ok: false; readonly error: string };

const entryKey = (entry: { readonly context: string | null; readonly msgid: string }): string =>
  `${entry.context ?? ""}\u0004${entry.msgid}`;

/** Merges the PO entries of each locale of one domain into one catalog. */
export const buildCatalog = (
  domain: Domain,
  entriesByLocale: Readonly<Record<Locale, ReadonlyArray<PoEntry>>>,
): CatalogResult => {
  const merged = new Map<
    string,
    {
      context: string | null;
      msgid: string;
      plural: string | null;
      translations: Partial<Record<Locale, ReadonlyArray<string>>>;
    }
  >();

  for (const locale of locales) {
    for (const entry of entriesByLocale[locale]) {
      const key = entryKey(entry);
      const existing = merged.get(key) ?? {
        context: entry.context,
        msgid: entry.msgid,
        plural: entry.plural,
        translations: {},
      };
      if (existing.plural !== entry.plural) {
        return {
          ok: false,
          error: `The plural form of "${entry.msgid}" differs between locales in the ${domain} domain`,
        };
      }
      existing.translations[locale] = entry.forms;
      merged.set(key, existing);
    }
  }

  const ids = new Map<string, string>();
  const messages: Array<CatalogMessage> = [];
  for (const message of merged.values()) {
    const id = messageId(domain, message.msgid, message.context);
    const clash = ids.get(id);
    if (clash !== undefined) {
      return {
        ok: false,
        error: `Identifier ${id} is the same for "${clash}" and "${message.msgid}"`,
      };
    }
    ids.set(id, message.msgid);
    messages.push({ id, ...message });
  }
  messages.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return { ok: true, catalog: { domain, messages } };
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

const isForms = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const optionalString = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

const parseTranslations = (value: unknown): CatalogMessage["translations"] => {
  const source = isRecord(value) ? value : {};
  return Object.fromEntries(
    locales.flatMap((locale) => {
      const forms = source[locale];
      return isForms(forms) ? [[locale, forms]] : [];
    }),
  );
};

const parseMessage = (value: unknown): CatalogMessage | string => {
  const source = isRecord(value) ? value : {};
  const id = optionalString(source["id"]);
  const msgid = optionalString(source["msgid"]);
  return id === null || msgid === null
    ? `Invalid catalog message: ${JSON.stringify(value)}`
    : {
        id,
        msgid,
        context: optionalString(source["context"]),
        plural: optionalString(source["plural"]),
        translations: parseTranslations(source["translations"]),
      };
};

/** Reads the content of a catalog file. Returns an error message for invalid content. */
export const parseCatalog = (value: unknown): Catalog | string => {
  const source = isRecord(value) ? value : {};
  const domain = domains.find((known) => known === source["domain"]);
  const messages = Array.isArray(source["messages"]) ? source["messages"].map(parseMessage) : [];
  const invalid = messages.find((message) => typeof message === "string");
  if (domain === undefined || invalid !== undefined) {
    return invalid ?? `Invalid catalog domain: ${JSON.stringify(source["domain"])}`;
  }
  return { domain, messages: messages.filter((message) => typeof message !== "string") };
};

/** Parses the PO source of each locale of one domain and merges it into one catalog. */
export const convertPo = (
  domain: Domain,
  sources: Readonly<Record<Locale, string>>,
): Catalog | string => {
  const en = parsePo(sources.en);
  const nl = parsePo(sources.nl);
  if (!en.ok || !nl.ok) {
    const errors = [en.ok ? null : `en ${en.error}`, nl.ok ? null : `nl ${nl.error}`];
    return `${domain}: ${errors.filter((error) => error !== null).join("; ")}`;
  }
  const result = buildCatalog(domain, { en: en.entries, nl: nl.entries });
  return result.ok ? result.catalog : result.error;
};
