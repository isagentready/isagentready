/**
 * How the scanner produces text for people.
 *
 * The Elixir checkers do not translate. A checkpoint stores the English
 * Gettext `msgid` of the `scanner` domain in `name`, `details`,
 * `recommendation` and `why`, with `%{name}` placeholders. The values go in
 * `details_bindings` and `recommendation_bindings`. `IsagentreadyWeb.ScanTranslations`
 * translates at render time (`Gettext.dgettext/4`), or only interpolates for
 * the API and the reports.
 *
 * The port keeps this contract. The message identifier is the `msgid`
 * string, so stored scans and parity diffs stay identical. A checker never
 * calls a catalog. The web application gives a `MessageCatalog` to the
 * functions below.
 */
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import type { Bindings, Checkpoint, TrainingExposureCheck } from "./checkpoint.ts";

/** A message identifier with its bindings. */
export interface Message {
  readonly id: string;
  readonly bindings: Bindings | undefined;
}

/** Creates a message. `id` must be the exact English `msgid` of the `.po` files. */
export const message = (id: string, bindings?: Bindings): Message => ({ id, bindings });

/**
 * The checkpoint keys for a `details` message: `details` and, when the
 * message has bindings, `details_bindings`. An Elixir checker without
 * bindings leaves the key out, so this function does too.
 */
export const detailsOf = (
  value: Message,
): { readonly details: string; readonly details_bindings?: Bindings } =>
  value.bindings === undefined
    ? { details: value.id }
    : { details: value.id, details_bindings: value.bindings };

/** The checkpoint keys for a `recommendation` message. */
export const recommendationOf = (
  value: Message,
): { readonly recommendation: string; readonly recommendation_bindings?: Bindings } =>
  value.bindings === undefined
    ? { recommendation: value.id }
    : { recommendation: value.id, recommendation_bindings: value.bindings };

/** The Gettext domains that hold scanner text. */
export type MessageDomain = "scanner" | "methodology";

/**
 * The interface that the message catalogs (converted from
 * `priv/gettext/<locale>/LC_MESSAGES/<domain>.po`) must give to the scanner.
 *
 * `lookup` returns the `msgstr` for an exact `msgid`, or `undefined` when the
 * catalog has no entry or an empty `msgstr`. Gettext then falls back to the
 * `msgid`. The scanner domain has no plural forms.
 */
export interface MessageCatalog {
  readonly lookup: (domain: MessageDomain, locale: string, msgid: string) => string | undefined;
}

/** `Kernel.to_string/1` for a binding value. A list is iodata: its parts join. */
const bindingText = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value === null || value === undefined) {
    return "";
  }
  if (Arr.isArray(value)) {
    return Arr.join(Arr.map(value, bindingText), "");
  }
  // Elixir raises `Protocol.UndefinedError` for a map binding. The port gives an empty text.
  return "";
};

/**
 * `ScanTranslations.interpolate/2` and the interpolation of Gettext: fills
 * each `%{name}` placeholder in one pass over the template. A binding value
 * is not searched again, so a value from a scanned page cannot expand another
 * binding. A placeholder without a binding stays.
 *
 * Gettext fills in one pass. `ScanTranslations.interpolate/2` replaces one
 * binding after the other, in key order. The results differ only when a
 * binding value contains a placeholder (see the port guide).
 */
export const interpolate = (template: string, bindings: Bindings): string => {
  let result = "";
  let cursor = 0;
  for (const match of Str.matchAll(template, /%\{([^{}]+)\}/g)) {
    const name = match[1] ?? "";
    const value = Rec.has(bindings, name) ? bindingText(bindings[name]) : match[0];
    const start = match.index ?? cursor;
    result += Str.slice(template, cursor, start) + value;
    cursor = start + match[0].length;
  }
  return result + Str.slice(template, cursor);
};

const placeholderNames = (value: string): ReadonlyArray<string> => [
  ...new Set(Array.from(Str.matchAll(value, /%\{(\w+)\}/g), (match) => match[1] ?? "")),
];

/**
 * `ScanTranslations.translate/2`. When a placeholder of the text has no
 * binding, the text is only interpolated, as in Elixir.
 */
export const translate = (
  catalog: MessageCatalog,
  locale: string,
  value: string,
  bindings: Bindings,
  domain: MessageDomain = "scanner",
): string => {
  const names = placeholderNames(value);
  if (!Arr.every(names, (name) => Rec.has(bindings, name))) {
    return interpolate(value, bindings);
  }
  const translated = catalog.lookup(domain, locale, value);
  const template = translated === undefined || translated === "" ? value : translated;
  return interpolate(template, bindings);
};

type TranslatableKey = "name" | "details" | "recommendation" | "why";

const bindingsFor = (checkpoint: Checkpoint, key: TranslatableKey): Bindings => {
  switch (key) {
    case "details":
      return checkpoint.details_bindings ?? {};
    case "recommendation":
      return checkpoint.recommendation_bindings ?? {};
    case "name":
    case "why":
      return {};
    default: {
      const exhaustive: never = key;
      return exhaustive;
    }
  }
};

const translateField = (
  catalog: MessageCatalog,
  locale: string,
  value: string | null | undefined,
  bindings: Bindings,
): string | null | undefined =>
  typeof value === "string" && value !== "" ? translate(catalog, locale, value, bindings) : value;

/** `ScanTranslations.translate_checkpoint/1`: translates name, details, recommendation and why. */
export const translateCheckpoint = (
  catalog: MessageCatalog,
  locale: string,
  checkpoint: Checkpoint,
): Checkpoint => {
  const name = translateField(catalog, locale, checkpoint.name, bindingsFor(checkpoint, "name"));
  const details = translateField(
    catalog,
    locale,
    checkpoint.details,
    bindingsFor(checkpoint, "details"),
  );
  const result: Checkpoint = {
    ...checkpoint,
    name: name ?? checkpoint.name,
    details: details ?? checkpoint.details,
  };
  const recommendation = translateField(
    catalog,
    locale,
    checkpoint.recommendation,
    bindingsFor(checkpoint, "recommendation"),
  );
  const why = translateField(catalog, locale, checkpoint.why, bindingsFor(checkpoint, "why"));
  return {
    ...result,
    ...(recommendation === undefined ? {} : { recommendation }),
    ...(why === undefined ? {} : { why }),
  };
};

/** `ScanTranslations.translate_training_check/1`: translates name and details. */
export const translateTrainingCheck = (
  catalog: MessageCatalog,
  locale: string,
  check: TrainingExposureCheck,
): TrainingExposureCheck => ({
  ...check,
  name: check.name === "" ? check.name : translate(catalog, locale, check.name, {}),
  details:
    check.details === ""
      ? check.details
      : translate(catalog, locale, check.details, check.details_bindings ?? {}),
});

/**
 * `ScanTranslations.interpolate_checkpoint/1`: fills the placeholders of
 * details and recommendation without translation (API and reports).
 */
export const interpolateCheckpoint = (checkpoint: Checkpoint): Checkpoint => {
  const details =
    checkpoint.details_bindings !== undefined &&
    checkpoint.details_bindings !== null &&
    Rec.keys(checkpoint.details_bindings).length > 0
      ? interpolate(checkpoint.details, checkpoint.details_bindings)
      : checkpoint.details;
  const recommendationBindings = checkpoint.recommendation_bindings;
  const recommendation =
    typeof checkpoint.recommendation === "string" &&
    recommendationBindings !== undefined &&
    recommendationBindings !== null &&
    Rec.keys(recommendationBindings).length > 0
      ? interpolate(checkpoint.recommendation, recommendationBindings)
      : checkpoint.recommendation;
  return {
    ...checkpoint,
    details,
    ...(recommendation === undefined ? {} : { recommendation }),
  };
};
