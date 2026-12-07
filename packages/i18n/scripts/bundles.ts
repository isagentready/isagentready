/**
 * Converts catalog messages to the message bundles of the Paraglide compiler.
 *
 * The conversion keeps the Gettext rules:
 *
 * - An empty msgstr falls back to the msgid (or to the msgid_plural for the plural form).
 * - A plural message selects form 0 when `count` is 1 and form 1 otherwise. This is the
 *   rule `nplurals=2; plural=(n != 1)` of the `en` and `nl` catalogs.
 * - `%{name}` interpolates the binding `name`.
 */
import type { compileCatalog } from "@inlang/paraglide-js";
import { locales, type CatalogMessage, type Locale } from "./catalog.ts";

type CatalogInput = Parameters<typeof compileCatalog>[0]["catalog"];
type BundleNested = CatalogInput["bundles"][number];
type MessageNested = BundleNested["messages"][number];
type Variant = MessageNested["variants"][number];
type Pattern = Variant["pattern"];

const placeholder = /%\{(\w+)\}/g;

/** Splits a Gettext string into text parts and variable references. */
export const toPattern = (text: string): Pattern => {
  const pattern: Pattern = [];
  let last = 0;
  for (const match of text.matchAll(placeholder)) {
    if (match.index > last) {
      pattern.push({ type: "text", value: text.slice(last, match.index) });
    }
    pattern.push({
      type: "expression",
      arg: { type: "variable-reference", name: match[1] ?? "" },
    });
    last = match.index + match[0].length;
  }
  if (last < text.length || pattern.length === 0) {
    pattern.push({ type: "text", value: text.slice(last) });
  }
  return pattern;
};

const placeholders = (texts: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set(
    texts.flatMap((text) => [...text.matchAll(placeholder)].map((match) => match[1] ?? "")),
  ),
];

/** The text that Gettext shows for one form of one message in one locale. */
const formText = (message: CatalogMessage, locale: Locale, form: number): string => {
  const translated = message.translations[locale]?.[form] ?? "";
  if (translated !== "") {
    return translated;
  }
  return form === 0 || message.plural === null ? message.msgid : message.plural;
};

const singularMessage = (message: CatalogMessage, locale: Locale): MessageNested => ({
  id: `${message.id}:${locale}`,
  bundle_id: message.id,
  locale,
  selectors: [],
  variants: [
    {
      id: `${message.id}:${locale}:0`,
      message_id: `${message.id}:${locale}`,
      matches: [],
      pattern: toPattern(formText(message, locale, 0)),
    },
  ],
});

const pluralMessage = (message: CatalogMessage, locale: Locale): MessageNested => ({
  id: `${message.id}:${locale}`,
  bundle_id: message.id,
  locale,
  selectors: [{ type: "variable-reference", name: "count" }],
  variants: [
    {
      id: `${message.id}:${locale}:one`,
      message_id: `${message.id}:${locale}`,
      matches: [{ type: "literal-match", key: "count", value: "1" }],
      pattern: toPattern(formText(message, locale, 0)),
    },
    {
      id: `${message.id}:${locale}:other`,
      message_id: `${message.id}:${locale}`,
      matches: [{ type: "catchall-match", key: "count" }],
      pattern: toPattern(formText(message, locale, 1)),
    },
  ],
});

export const toBundle = (message: CatalogMessage): BundleNested => {
  const texts = locales.flatMap((locale) =>
    message.plural === null
      ? [formText(message, locale, 0)]
      : [formText(message, locale, 0), formText(message, locale, 1)],
  );
  const inputs = new Set(placeholders(texts));
  if (message.plural !== null) {
    inputs.add("count");
  }
  return {
    id: message.id,
    declarations: [...inputs].map((name) => ({ type: "input-variable", name })),
    messages: locales.map((locale) =>
      message.plural === null ? singularMessage(message, locale) : pluralMessage(message, locale),
    ),
  };
};
