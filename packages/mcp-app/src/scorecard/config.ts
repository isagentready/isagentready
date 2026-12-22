/** The data that the Worker puts into the HTML of the scorecard. */

/** The place of the config in the built HTML. `views.ts` puts the JSON of the config there. */
export const CONFIG_SLOT = "__VIEW_CONFIG__";

/** The keys of the card texts. The text of `methodology` holds `{version}`, `scanned` holds `{time}`. */
export type CardText =
  | "title"
  | "waiting"
  | "scanning"
  | "running"
  | "noScan"
  | "loadFailed"
  | "canceled"
  | "unsupported"
  | "incomplete"
  | "incompleteBody"
  | "noIssues"
  | "notMeasurable"
  | "notApplicable"
  | "unavailable"
  | "scoreUnavailable"
  | "categories"
  | "fixFirst"
  | "howToFix"
  | "grade"
  | "methodology"
  | "scanned"
  | "fullReport"
  | "high"
  | "medium";

export interface ScorecardConfig {
  /** The origin of the site. The card links no other origin. */
  readonly base: string;
  readonly copy: Readonly<Record<"en" | "nl", Readonly<Record<CardText, string>>>>;
}
