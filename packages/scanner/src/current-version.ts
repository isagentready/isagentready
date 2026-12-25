/**
 * The methodology version of every new scan. A stored scan keeps its own
 * version for ever; `methodology.ts` keeps the versions of the Elixir
 * scanner, and `methodologyVersion` there stays the newest Elixir version.
 */
import { methodology202701, version202701 } from "./methodology-2027-01.ts";
import { currentColourBands, legacyColourBands } from "./score-colours.ts";
import { isHeadlineVersion } from "./version-generation.ts";

export const currentMethodologyVersion: string = methodology202701;

/**
 * The headline categories of the current version. Agent interfaces counts
 * only for a site that advertises an interface.
 */
export const currentCategoryCount: number = version202701.categories.length;

/** Every checkpoint of the current version: the gate, the headline and the panels. */
export const currentCheckpointCount: number = version202701.checkpoints.length;

/** The grade bands of the current version, highest first. */
export const currentGradeBands: ReadonlyArray<readonly [number, string]> = version202701.gradeBands;

/**
 * True for a version whose scans have an outcome. Under such a version, a
 * completed scan without a headline is not measurable or incomplete, and
 * its checkpoints do not describe the site.
 */
export const hasScanOutcome = (version: string | null): boolean => isHeadlineVersion(version);

/** The score colours of a methodology version. A scan without a version is an Elixir scan. */
export const colourBandsOf = (
  version: string | null,
): typeof currentColourBands | typeof legacyColourBands =>
  hasScanOutcome(version) ? currentColourBands : legacyColourBands;
