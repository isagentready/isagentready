/**
 * The identifier scheme of the messages. docs/development/i18n.md describes it.
 *
 * id = `<domain>_<slug>_<hash>`
 *
 * - `slug`: the first six words of the msgid, lowercase ASCII, joined with `_`.
 * - `hash`: FNV-1a (32 bit) of the UTF-8 bytes of `<msgctxt>\u0004<msgid>`, as 8 hex digits.
 *
 * The identifier depends only on the domain, the context and the msgid.
 * A change of the English source text gives a new identifier, the same as a new msgid in Gettext.
 */

/** The domains that `scripts/convert-po.ts` converts from the Gettext catalogs of the Elixir application. */
export const gettextDomains = ["default", "errors", "methodology", "scanner"] as const;

/**
 * Every domain. `web` and `rendering` hold copy that only the TypeScript application has. They
 * have no Gettext source: `catalog/web.json` and `catalog/rendering.json` are the sources, and
 * contributors edit them by hand. `rendering` holds the text of the PDF report and of the OG
 * image, which Phoenix renders in English only. `monitoring` holds the copy of
 * `IsagentreadyWeb.MonitoringCopy` that is outside Gettext;
 * `scripts/convert-monitoring-copy.ts` writes it from the Elixir source.
 */
export const domains = [...gettextDomains, "web", "rendering", "monitoring"] as const;

export type GettextDomain = (typeof gettextDomains)[number];
export type Domain = (typeof domains)[number];

const fnvOffset = 0x811c9dc5;
const fnvPrime = 0x01000193;

/** FNV-1a, 32 bit, over the UTF-8 bytes of the input. Returns 8 lowercase hex digits. */
export const fnv1a32 = (input: string): string => {
  let hash = fnvOffset;
  for (const byte of new TextEncoder().encode(input)) {
    hash ^= byte;
    hash = Math.imul(hash, fnvPrime) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
};

const maxSlugWords = 6;

/** The readable part of an identifier. */
export const messageSlug = (msgid: string): string =>
  msgid
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replaceAll(/%\{(\w+)\}/g, " $1 ")
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "")
    .slice(0, maxSlugWords)
    .join("_");

/** The identifier of one message. */
export const messageId = (domain: Domain, msgid: string, context: string | null = null): string => {
  const slug = messageSlug(msgid);
  const hash = fnv1a32(`${context ?? ""}\u0004${msgid}`);
  return slug === "" ? `${domain}_${hash}` : `${domain}_${slug}_${hash}`;
};
