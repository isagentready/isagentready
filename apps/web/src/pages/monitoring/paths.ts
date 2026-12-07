/** The paths of the monitoring pages. Plain code: the route components and the server use it. */

export type Locale = "en" | "nl";

/** The kinds of e-mail links. */
export type LinkKind = "access" | "email" | "recovery";

export const localeOf = (value: string | undefined): Locale => (value === "nl" ? "nl" : "en");

/** The path of the confirmation page of a link kind. */
export const linkPath = (kind: LinkKind, locale: Locale): string =>
  kind === "access"
    ? `/${locale}/monitoring/access`
    : kind === "email"
      ? `/${locale}/monitoring/email/verify`
      : `/${locale}/monitoring/recovery`;

/**
 * Decodes an ASCII percent-encoded token without throwing on invalid `%`
 * sequences. Returns `null` when any `%` escape is malformed or non-ASCII.
 */
export const decodeAsciiToken = (raw: string): string | null =>
  /%(?![0-7][0-9A-Fa-f])/.test(raw)
    ? null
    : raw.replace(/%([0-7][0-9A-Fa-f])/g, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      );
