/**
 * The points of each discovery checkpoint. A decision names an award, and
 * this table gives the score of the award. A change of points is a change in
 * this table only. The score roles are in `methodology.ts`.
 *
 * Each value is the score of `DiscoveryChecker` in Elixir. `max` is the
 * maximum score and the score of a pass. The other keys are partial awards.
 */
export const discoveryPoints = {
  "1.1": { max: 15, partial: 8 },
  "1.2": { max: 20, partial: 13 },
  "1.3": { max: 15, partial: 8 },
  "1.4": { max: 15, partial: 8 },
  "1.5": { max: 15, partial: 8 },
  "1.6": { max: 10, partial: 7 },
  "1.7": { max: 15, partial: 10, wrongType: 8 },
  "1.8": { max: 15 },
  "1.9": { max: 10 },
  "1.10": { max: 10, partial: 5 },
  "1.11": { max: 10 },
  "1.12": { max: 10 },
  "1.13": { max: 10, partial: 5 },
  "1.14": { max: 10, partial: 5 },
  "1.15": { max: 10, partial: 5 },
} as const satisfies Readonly<
  Record<string, Readonly<Record<string, number>> & { readonly max: number }>
>;

/** The id of a discovery checkpoint. */
export type DiscoveryId = keyof typeof discoveryPoints;
