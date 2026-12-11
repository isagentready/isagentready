/**
 * `pnpm scan --min-grade`: the weekly self-scan fails when the grade of the
 * site falls below the minimum grade.
 */
import { currentGradeBands } from "@isagentready/scanner/current-version";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { gradeShortfall, minimumGradeChoices } from "../src/minimumGrade.ts";

const minimumOf = (grade: string): number =>
  Option.match(
    Arr.findFirst(minimumGradeChoices, ([name]) => name === grade),
    { onNone: () => Number.NaN, onSome: ([, score]) => score },
  );

describe("pnpm scan --min-grade", () => {
  it("offers each grade of the current methodology with its minimum score", () => {
    expect(minimumGradeChoices).toEqual(
      Arr.map(currentGradeBands, ([score, grade]) => [grade, score]),
    );
  });

  it("passes a score at or above the minimum score of the grade", () => {
    const minimum = minimumOf("A");
    expect(gradeShortfall({ overall_score: minimum, letter_grade: "A" }, minimum)).toStrictEqual(
      Option.none(),
    );
    expect(gradeShortfall({ overall_score: 99, letter_grade: "A" }, minimum)).toStrictEqual(
      Option.none(),
    );
  });

  it("fails a score below the minimum score of the grade", () => {
    const minimum = minimumOf("A");
    expect(
      gradeShortfall({ overall_score: minimum - 1, letter_grade: "B" }, minimum),
    ).toStrictEqual(
      Option.some(`Grade B (${minimum - 1}) is below the minimum grade A (${minimum}).`),
    );
  });

  it("fails a scan without a score", () => {
    expect(
      gradeShortfall({ overall_score: null, letter_grade: null }, minimumOf("F")),
    ).toStrictEqual(Option.some("The scan has no score, so it has no grade."));
  });
});
