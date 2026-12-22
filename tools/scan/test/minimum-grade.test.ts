/**
 * `pnpm scan --min-grade`: the weekly self-scan fails when the grade of the
 * site falls below the minimum grade.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  currentGradeBands,
  currentMethodologyVersion,
} from "@isagentready/scanner/current-version";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { enforceMinimumGrade } from "../src/command.ts";
import { gradeShortfall, minimumGradeChoices } from "../src/minimumGrade.ts";
import { runFixtureScan } from "./support/fixture-scan.ts";

const current = currentMethodologyVersion;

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
    expect(
      gradeShortfall(
        { methodology_version: current, overall_score: minimum, letter_grade: "A" },
        minimum,
      ),
    ).toStrictEqual(Option.none());
    expect(
      gradeShortfall(
        { methodology_version: current, overall_score: 99, letter_grade: "A" },
        minimum,
      ),
    ).toStrictEqual(Option.none());
  });

  it("fails a score below the minimum score of the grade", () => {
    const minimum = minimumOf("A");
    expect(
      gradeShortfall(
        { methodology_version: current, overall_score: minimum - 1, letter_grade: "B" },
        minimum,
      ),
    ).toStrictEqual(
      Option.some(`Grade B (${minimum - 1}) is below the minimum grade A (${minimum}).`),
    );
  });

  it("fails a scan without a score", () => {
    expect(
      gradeShortfall(
        { methodology_version: current, overall_score: null, letter_grade: null },
        minimumOf("F"),
      ),
    ).toStrictEqual(Option.some("The scan has no score, so it has no grade."));
  });

  it("fails a scan of another methodology, because its grades have other bands", () => {
    expect(
      gradeShortfall(
        { methodology_version: "2026-10-30", overall_score: 37, letter_grade: "D" },
        minimumOf("D"),
      ),
    ).toStrictEqual(
      Option.some(
        `The scan uses methodology 2026-10-30. --min-grade needs methodology ${current}.`,
      ),
    );
  });

  it.effect("makes the command fail when the score is below the minimum", () =>
    Effect.gen(function* () {
      const minimum = minimumOf("A");
      const failure = yield* enforceMinimumGrade(
        { methodology_version: current, overall_score: minimum - 1, letter_grade: "B" },
        Option.some(minimum),
      ).pipe(Effect.flip);
      expect(failure).toMatchObject({
        _tag: "@isagentready/scan-tool/ScanCommandError",
        message: `Grade B (${minimum - 1}) is below the minimum grade A (${minimum}).`,
      });
      yield* enforceMinimumGrade(
        { methodology_version: current, overall_score: minimum - 1, letter_grade: "B" },
        Option.none(),
      );
      yield* enforceMinimumGrade(
        { methodology_version: current, overall_score: minimum, letter_grade: "A" },
        Option.some(minimum),
      );
    }),
  );

  it.effect(
    "fails the command end to end on the fixture replay when --min-grade A is not met",
    () =>
      Effect.gen(function* () {
        const failure = yield* runFixtureScan(["--min-grade", "A"]).pipe(Effect.flip);
        expect(failure).toMatchObject({
          _tag: "@isagentready/scan-tool/ScanCommandError",
          message: expect.stringMatching(
            /^Grade [B-F] \(\d+\) is below the minimum grade A \(\d+\)\.$/,
          ),
        });
      }).pipe(Effect.provide(NodeServices.layer)),
    60_000,
  );

  it.effect(
    "passes the command end to end on the fixture replay when --min-grade F is met",
    () => runFixtureScan(["--min-grade", "F"]).pipe(Effect.provide(NodeServices.layer)),
    60_000,
  );
});
