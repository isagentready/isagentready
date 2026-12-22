/** `pnpm scan --min-score` and `--min-page-score`, on the replay of the fixture site. */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as TestConsole from "effect/testing/TestConsole";
import { scoreShortfall } from "../src/minimumGrade.ts";
import { runFixtureScan } from "./support/fixture-scan.ts";

/** Runs the command, and gives its failure, its new output and the content of its file. */
const scanned = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const out = path.join(yield* fs.makeTempDirectoryScoped(), "scan.json");
    const before = yield* TestConsole.logLines;
    const result = yield* Effect.result(runFixtureScan([...args, "--out", out]));
    const lines = Arr.drop(yield* TestConsole.logLines, before.length);
    return {
      failure: Option.getOrUndefined(Result.getFailure(result)),
      score: Number(/^(?:Overall|Page score): (\d+)/.exec(String(lines[0]))?.[1]),
      file: yield* fs.readFileString(out),
    };
  });

describe("scoreShortfall", () => {
  it("accepts a score at the minimum, and refuses a score below it or no score", () => {
    expect(scoreShortfall("Score", 80, 80)).toStrictEqual(Option.none());
    expect(scoreShortfall("Score", 79, 80)).toStrictEqual(
      Option.some("Score 79 is below the minimum 80."),
    );
    expect(scoreShortfall("Page score", null, 0)).toStrictEqual(
      Option.some("The scan has no page score."),
    );
  });
});

describe("the minimum score flags", () => {
  it.effect.each([
    { mode: [], flag: "--min-score", name: "Score" },
    { mode: ["--page"], flag: "--min-page-score", name: "Page score" },
  ])(
    "$flag passes at the score and fails above it, after the summary",
    ({ flag, mode, name }) =>
      Effect.gen(function* () {
        const { failure, file, score } = yield* scanned([...mode, flag, "0"]);
        expect(failure).toBeUndefined();
        expect(score).toBeGreaterThan(0);
        expect((yield* scanned([...mode, flag, String(score)])).failure).toBeUndefined();
        // The output and the file of a scan below the minimum are the same as without a minimum.
        const below = yield* scanned([...mode, flag, "100"]);
        expect(below).toMatchObject(
          score === 100
            ? { score, file, failure: undefined }
            : {
                score,
                file,
                failure: {
                  _tag: "@isagentready/scan-tool/ScanCommandError",
                  message: `${name} ${score} is below the minimum 100.`,
                },
              },
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    60_000,
  );

  it.effect.each([
    [["--min-page-score", "50"], "--min-page-score needs --page."],
    [["--page", "--min-score", "50"], "Use --min-page-score with --page, not --min-score."],
  ] as const)("refuses %j before the scan", ([args, message]) =>
    Effect.gen(function* () {
      expect(yield* runFixtureScan(args).pipe(Effect.flip)).toMatchObject({ message });
      expect(yield* TestConsole.logLines).toStrictEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each(["-1", "101", "7.5", "high"])("refuses the minimum %s", (value) =>
    Effect.gen(function* () {
      const failure = yield* runFixtureScan([`--min-score=${value}`]).pipe(Effect.flip);
      expect(failure._tag).not.toBe("@isagentready/scan-tool/ScanCommandError");
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
