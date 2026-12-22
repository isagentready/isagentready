/** The data that the Worker puts into the HTML of the scorecard. */
import type { ViewConfig } from "../config.ts";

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

export type ScorecardConfig = ViewConfig<CardText>;
