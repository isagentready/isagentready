/**
 * The score colours of the methodology versions, as inclusive score ranges.
 * This module has no imports: the browser code of the website reads it, and
 * the methodology modules bring the schema modules of Effect into its bundle.
 */

/**
 * The score colours of the current version: red below 60, orange 60 to 74,
 * green from 75 (methodology-proposal.md, "Grade bands"). The rankings, the
 * home page and the badge read them.
 */
export const currentColourBands = {
  high: [75, 100],
  mid: [60, 74],
  low: [0, 59],
} as const;

/** The score colours of the Elixir versions: green from 70, orange from 40. */
export const legacyColourBands = {
  high: [70, 100],
  mid: [40, 69],
  low: [0, 39],
} as const;
