import { domains, type Domain } from "../src/message-id.ts";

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
