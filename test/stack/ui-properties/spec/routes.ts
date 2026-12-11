/**
 * The data of the UI property lane. The lane harness (`../bombadil.test.ts`) and the
 * Bombadil specification both import this module, so it imports nothing.
 */

/** The fixture sites that the lane scans before Bombadil starts. */
export const SCANNED_DOMAINS = ["site-41.fixture.test", "site-42.fixture.test"] as const;

/**
 * Pages that a click path from the home page reaches only after many steps. The
 * `visit` action of the specification opens one of them directly.
 */
export const DEEP_LINKS: ReadonlyArray<string> = [
  "/en",
  "/nl",
  `/en/scan/${SCANNED_DOMAINS[0]}`,
  `/nl/scan/${SCANNED_DOMAINS[1]}`,
  `/en/compare/${SCANNED_DOMAINS[0]}/${SCANNED_DOMAINS[1]}`,
  `/en/compare/${SCANNED_DOMAINS[0]}`,
  "/en/compare",
  "/en/rankings",
  "/en/methodology",
  "/en/tools",
  "/en/tools/robots-txt-tester",
  "/en/tools/llms-txt-generator",
  "/en/tools/structured-data-validator",
  "/en/blog",
  "/en/about",
  "/en/developers",
  "/en/monitoring",
  "/en/audits",
];

/**
 * The values that the `typeUrl` action types into a URL field: scanned and new fixture
 * sites, an unknown fixture host, and values that the URL validation refuses. Each
 * fixture host stays inside the scan runner container.
 */
export const URL_FIELD_VALUES: ReadonlyArray<string> = [
  SCANNED_DOMAINS[0],
  `https://${SCANNED_DOMAINS[1]}/`,
  "site-43.fixture.test",
  "missing.fixture.test",
  "localhost",
  "127.0.0.1",
  "http://[::1]/",
  "not a url",
  "https://",
  "ftp://site-41.fixture.test",
  "exa mple.fixture.test",
  "xn--.fixture.test",
  "site。fixture。test",
  "a".repeat(300),
];

/** The four hostile domains of `HOSTILE_DOMAINS` in `../../support/rankingsSeed.ts`. */
const HOSTILE_SEED_DOMAINS: ReadonlyArray<string> = [
  '<script>alert("x")</script>.example',
  "evil\u202Emoc.example",
  "100%_off.example",
  `${"a".repeat(230)}.example`,
];

/**
 * True for a path segment that names a seeded rankings row (`../../support/rankingsSeed.ts`):
 * `site-00.example` to `site-59.example`, or a hostile domain as text or URL-encoded.
 */
const isSeededSegment = (segment: string): boolean =>
  /^site-\d{2}\.example$/.test(segment) ||
  HOSTILE_SEED_DOMAINS.some(
    (domain) => segment === domain || segment === encodeURIComponent(domain),
  );

/**
 * True for a link to the report or the comparison of a seeded rankings row. The seed writes the
 * rankings rows without a stored report, so their report pages answer 503. A real completed
 * scan always has a report.
 */
export const isSeededRankingLink = (href: string | null): boolean => {
  const match = href === null ? null : /^\/(?:en|nl)\/(?:scan|compare)\/([^?#]*)/.exec(href);
  return match !== null && (match[1] ?? "").split("/").some(isSeededSegment);
};
