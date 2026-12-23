/**
 * The purpose profiles of a scan under `2027-01` in contract 3.2. Such a scan
 * stores the state of a profile, as contract 4.0 does, and its version has its
 * own grade bands.
 */
import { gradeIn } from "@isagentready/scanner/headline-scoring";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import type { ProfileResult } from "./schema.ts";
import { type Fields, fieldOf } from "./values.ts";

/** The fields of contract 3.2 for each profile state of contract 4.0. */
const profileStates = {
  scored: { applicable: true, completeness: "complete" },
  not_applicable: { applicable: false, completeness: "not_applicable" },
  // No evidence, so no claim of applicability.
  unavailable: { applicable: null, completeness: "incomplete" },
} as const;

const profilesOf202701: ReadonlyArray<string> = Rec.keys(version202701.profiles);

const stateOf = (name: string, stored: Fields): keyof typeof profileStates => {
  // The version has no result for a profile that it does not contain.
  if (!Arr.contains(profilesOf202701, name)) {
    return "not_applicable";
  }
  const state = fieldOf(stored, "state");
  return state === "scored" || state === "not_applicable" ? state : "unavailable";
};

/** A stored profile with its own `applicable` and no state, as the older versions write it. */
const hasOwnApplicability = (stored: Fields): boolean =>
  stored["state"] === undefined && typeof stored["applicable"] === "boolean";

/** The result of one stored profile. `result` is the reading of the older versions. */
export const profileOf202701 = (
  name: string,
  stored: Fields,
  result: ProfileResult,
): ProfileResult => ({
  ...result,
  ...(hasOwnApplicability(stored) ? {} : profileStates[stateOf(name, stored)]),
  grade: result.score === null ? null : gradeIn(version202701.gradeBands, result.score),
});
