/**
 * The domains of the synthetic websites that `../../support/rankingsSeed.ts` writes with a
 * completed scan and without a stored report. The report page of such a website answers 503.
 *
 * This is the only list of these domains. The seed writes a website for each of them, and the
 * clicks of the UI property lane skip the links to them (`isSeededRankingLink` in `./routes.ts`).
 * Bombadil bundles this module for its own runtime, so the module imports nothing.
 */

/** The domain of the ordinary ranked website with this number, from 1. */
export const ordinaryDomain = (index: number): string =>
  `site-${String(index).padStart(2, "0")}.example`;

/** The domains of the ordinary ranked websites: three pages of 25. */
export const ORDINARY_DOMAINS: ReadonlyArray<string> = Array.from({ length: 60 }, (_, offset) =>
  ordinaryDomain(offset + 1),
);

/** Markup, a right-to-left override, LIKE wildcards and a very long name. */
export const HOSTILE_DOMAINS: ReadonlyArray<string> = [
  '<script>alert("x")</script>.example',
  "evil\u202Emoc.example",
  "100%_off.example",
  `${"a".repeat(230)}.example`,
];

/** The website with a completed scan that measured no score. */
export const BLOCKED_DOMAIN = "blocked-list.example";

/** The website with a completed scan of an earlier methodology. */
export const HISTORICAL_DOMAIN = "historical-list.example";

/** Each website above: a completed scan without a stored report. */
export const SEEDED_REPORT_DOMAINS: ReadonlyArray<string> = [
  ...ORDINARY_DOMAINS,
  ...HOSTILE_DOMAINS,
  BLOCKED_DOMAIN,
  HISTORICAL_DOMAIN,
];
