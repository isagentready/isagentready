/**
 * The corrections of the rules inside one methodology version. A correction
 * fixes a check that gave a wrong result and keeps the version. Two scans of
 * one version can then judge the same site in a different way. A scan stores
 * its revision, so monitoring can tell a corrected rule from a worse site.
 *
 * Add an entry when a change can give another status for the same site under
 * a released version. List each checkpoint whose status can change, also a
 * checkpoint that reads the result of a corrected one.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";

/** The revision of a scan with the first rules of its version, and of a scan without a revision. */
const firstRuleRevision = 1;

const words = (text: string): ReadonlyArray<string> => Str.split(text, " ");

/** The checkpoints that each correction changed, oldest first. The first entry makes revision 2. */
const corrections: ReadonlyMap<string, ReadonlyArray<ReadonlyArray<string>>> = new Map([
  [
    "2027-01",
    [
      Arr.flatMap(
        [
          "1.1 1.2 1.3 1.8 1.9 1.13",
          "2.3 2.7 2.8 ia.site-identity-schema",
          "3.5 3.6 3.10 3.12 3.14 3.15 ia.semantic-structure",
          "4.1 4.4 4.5 4.9 4.17 4.18 4.19 4.20 4.22 4.23 4.24 4.25 4.26 4.29 4.30",
          "5.7 5.10 5.11 ia.agent-auth-metadata",
        ],
        words,
      ),
      ["2.7"],
      words("4.17 4.19 4.23 5.7 ia.agent-auth-metadata"),
      words("4.18 4.20 4.24 4.25 4.26 4.29 ia.agent-auth-metadata"),
      ["3.13"],
      words("4.1 4.9 5.10 5.11"),
      ["1.3"],
      words("1.1 1.2"),
      words("1.5 2.3 2.4 2.6 2.7 2.8 ia.site-identity-schema"),
      words("1.1 1.2 1.3 1.4 1.5 1.6 1.7 1.8 1.9 1.13 1.14 1.15 5.7 ia.agent-auth-metadata"),
      words("1.2 1.3 1.13 4.5 5.7"),
      ["4.19"],
    ],
  ],
]);

const correctionsOf = (version: string | null): ReadonlyArray<ReadonlyArray<string>> =>
  (version === null ? undefined : corrections.get(version)) ?? [];

/** The revision of the rules that a new scan of the version uses. */
export const ruleRevisionOf = (version: string): number =>
  firstRuleRevision + correctionsOf(version).length;

/**
 * The checkpoints whose rule differs between two scans of one version. A scan
 * without a revision has the first rules.
 */
export const checkpointsCorrectedBetween = (
  version: string | null,
  left: number | undefined,
  right: number | undefined,
): ReadonlySet<string> => {
  const revisions = [left ?? firstRuleRevision, right ?? firstRuleRevision];
  return new Set(
    Arr.flatten(
      correctionsOf(version).slice(
        Math.min(...revisions) - firstRuleRevision,
        Math.max(...revisions) - firstRuleRevision,
      ),
    ),
  );
};
