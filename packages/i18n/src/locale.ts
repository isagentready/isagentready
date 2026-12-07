/**
 * Locale selection. docs/development/i18n.md describes the rules.
 *
 * - A page URL starts with the locale: `/en/...` or `/nl/...`. The first path segment selects the locale.
 * - `/` has no locale. The server redirects it to the locale that `preferredLocale` selects from `Accept-Language`.
 */
import {
  baseLocale,
  defineCustomClientStrategy,
  defineCustomServerStrategy,
  locales,
  type Locale,
} from "./paraglide/runtime.js";

/** The locale of a path, from its first segment. */
export const localeFromPath = (pathname: string): Locale | undefined => {
  const segment = pathname.split("/")[1];
  return locales.find((locale) => locale === segment);
};

type LanguageRange = { readonly language: string; readonly quality: number };

const parseRange = (range: string): LanguageRange => {
  const [tag = "", ...parameters] = range.trim().split(";");
  const qualityParameter = parameters
    .map((parameter) => parameter.trim())
    .find((parameter) => parameter.startsWith("q="));
  const quality = qualityParameter === undefined ? 1 : Number(qualityParameter.slice(2));
  return { language: tag.trim(), quality: Number.isNaN(quality) ? 0 : quality };
};

/**
 * The locale for `/`, from the `Accept-Language` header. The range with the highest
 * quality that names a supported language wins. The default is the base locale.
 */
export const preferredLocale = (acceptLanguage: string | null): Locale => {
  if (acceptLanguage === null) {
    return baseLocale;
  }
  const ranges = acceptLanguage
    .split(",")
    .map(parseRange)
    .toSorted((left, right) => right.quality - left.quality);
  for (const range of ranges) {
    const language = range.language.split("-")[0]?.toLowerCase();
    const locale = locales.find((candidate) => candidate === language);
    if (locale !== undefined) {
      return locale;
    }
  }
  return baseLocale;
};

defineCustomServerStrategy("custom-path", {
  getLocale: (request) =>
    request === undefined ? undefined : localeFromPath(new URL(request.url).pathname),
});

defineCustomClientStrategy("custom-path", {
  getLocale: () =>
    typeof location === "undefined" ? undefined : localeFromPath(location.pathname),
  // The route owns the locale. A change of locale is a navigation to the other prefix.
  setLocale: () => undefined,
});
