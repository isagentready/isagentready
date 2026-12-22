/**
 * The minimum values of `pnpm scan`: `--min-grade`, `--min-score` and
 * `--min-page-score`. The weekly self-scan of the
 * public site uses it: the scan fails when the grade falls below the minimum.
 * The grades are the grade bands of the current methodology.
 */
import {
  currentGradeBands,
  currentMethodologyVersion,
} from "@isagentready/scanner/current-version";
import { gradeIn } from "@isagentready/scanner/headline-scoring";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** Each grade of the current methodology with its minimum score, highest first. */
export const minimumGradeChoices: ReadonlyArray<readonly [string, number]> = Arr.map(
  currentGradeBands,
  ([score, grade]): readonly [string, number] => [grade, score],
);

/** The fields of a scan result that the minimum grade reads. */
export interface MinimumGradeInput {
  readonly methodology_version: string;
  readonly overall_score: number | null;
  readonly letter_grade: string | null;
}

/**
 * The reason why `result` does not reach `minimumScore`, or none. The
 * minimum uses the grade bands of the current methodology, so a scan of
 * another methodology does not reach it. A scan without a score (an outcome
 * that is not `scored`) has no grade, so it does not reach any minimum.
 */
export const gradeShortfall = (
  result: MinimumGradeInput,
  minimumScore: number,
): Option.Option<string> => {
  const minimumGrade = gradeIn(currentGradeBands, minimumScore);
  if (result.methodology_version !== currentMethodologyVersion) {
    return Option.some(
      `The scan uses methodology ${result.methodology_version}. --min-grade needs methodology ${currentMethodologyVersion}.`,
    );
  }
  if (result.overall_score === null) {
    return Option.some("The scan has no score, so it has no grade.");
  }
  if (result.overall_score < minimumScore) {
    return Option.some(
      `Grade ${result.letter_grade ?? "none"} (${result.overall_score}) is below the minimum grade ${minimumGrade} (${minimumScore}).`,
    );
  }
  return Option.none();
};

/**
 * The reason why a score does not reach `minimumScore`, or none. A scan
 * without a score does not reach any minimum, also not 0. `name` is the name
 * of the score in the message.
 */
export const scoreShortfall = (
  name: "Score" | "Page score",
  score: number | null,
  minimumScore: number,
): Option.Option<string> => {
  if (score === null) {
    return Option.some(`The scan has no ${Str.toLowerCase(name)}.`);
  }
  return score < minimumScore
    ? Option.some(`${name} ${score} is below the minimum ${minimumScore}.`)
    : Option.none();
};
