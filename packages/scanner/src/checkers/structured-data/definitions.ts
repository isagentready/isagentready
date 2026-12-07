/**
 * The checkpoint definitions of the structured data category: identifier,
 * name and points. The decision functions read the points from here, so a
 * change of the scoring rules changes this file only. The values are the
 * values of `StructuredDataChecker` (methodology `2026-10-30`).
 */

interface Definition<Points extends string> {
  readonly id: string;
  readonly name: string;
  /** The points for each scored outcome. `max` is the maximum score of an applicable checkpoint. */
  readonly points: Readonly<Record<Points | "max", number>>;
}

export const jsonLdPresent: Definition<never> = {
  id: "2.1",
  name: "JSON-LD present",
  points: { max: 20 },
};

export const organizationSchema: Definition<"missingProperties"> = {
  id: "2.2",
  name: "Organization / WebSite schema",
  points: { max: 15, missingProperties: 7 },
};

export const primarySchema: Definition<"incomplete"> = {
  id: "2.3",
  name: "Primary page schema",
  points: { max: 20, incomplete: 10 },
};

export const entityLinking: Definition<"noCrossReferences"> = {
  id: "2.4",
  name: "Entity linking (@id)",
  points: { max: 10, noCrossReferences: 7 },
};

export const schemaValidation: Definition<"minorIssues"> & {
  /** The most issues that still count as minor. */
  readonly minorIssueLimit: number;
  /** The most issues that the details and `observed` list. */
  readonly shownIssues: number;
} = {
  id: "2.6",
  name: "Schema validation",
  points: { max: 10, minorIssues: 5 },
  minorIssueLimit: 2,
  shownIssues: 5,
};

export const faqSchema: Definition<"noValidPairs"> = {
  id: "2.7",
  name: "FAQPage schema",
  points: { max: 10, noValidPairs: 5 },
};

export const authorAttribution: Definition<"metaOnly" | "relOnly"> = {
  id: "2.8",
  name: "Author attribution",
  points: { max: 10, metaOnly: 7, relOnly: 5 },
};

export const trustPages: Definition<"twoPages" | "onePage"> & {
  /** The visible characters that a trust page needs. */
  readonly minChars: number;
  /** The time for one page fetch. Three fetches run at the same time, inside the 15 s budget. */
  readonly fetchTimeoutMillis: number;
} = {
  id: "2.9",
  name: "Trust anchor pages",
  points: { max: 10, twoPages: 7, onePage: 3 },
  minChars: 500,
  fetchTimeoutMillis: 5_000,
};
