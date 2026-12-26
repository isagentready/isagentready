/**
 * `pnpm page-score:measure`: the statistics on small examples, and the
 * command on the synthetic recordings of the local fixture site.
 */
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import { pageScoreCommand } from "../src/page-score-command.ts";
import { type PageScoreRow, pageScoreTable, quantile, spearman } from "../src/page-score-table.ts";

const recordings = fileURLToPath(
  new URL("../../../lib/outbound-transport/test/recordings", import.meta.url),
);

const row = (site: number | null, page: number | null, access: number | null): PageScoreRow => ({
  site: "private-name",
  site_outcome: site === null ? "incomplete" : "scored",
  site_score: site,
  site_gaps: 0,
  page_outcome: page === null ? "not_measurable" : "scored",
  page_score: page,
  page_gaps: site === 10 ? 1 : 0,
  score_without_access: page,
  categories: [
    { id: "access_discovery", percentage: access, state: access === null ? "skipped" : "scored" },
  ],
});

describe("spearman", () => {
  it("is 1 for the same order, -1 for the reverse order", () => {
    expect(
      spearman([
        [1, 10],
        [2, 20],
        [3, 1000],
      ]),
    ).toBeCloseTo(1, 12);
    expect(
      spearman([
        [1, 3],
        [2, 2],
        [3, 1],
      ]),
    ).toBeCloseTo(-1, 12);
  });

  it("gives equal values the mean of their ranks", () => {
    // Ranks 1, 2.5, 2.5, 4 against 1, 2, 3, 4: 4.5 / sqrt(4.5 * 5).
    expect(
      spearman([
        [1, 1],
        [2, 2],
        [2, 3],
        [3, 4],
      ]),
    ).toBeCloseTo(4.5 / Math.sqrt(22.5), 12);
  });

  it("has no value for fewer than 3 pairs, or when all values are equal", () => {
    expect(
      spearman([
        [1, 1],
        [2, 2],
      ]),
    ).toBeNull();
    expect(
      spearman([
        [5, 1],
        [5, 2],
        [5, 3],
      ]),
    ).toBeNull();
  });
});

describe("quantile", () => {
  it("takes the nearest rank", () => {
    const values = [40, 10, 30, 20];
    expect(Arr.map([0, 0.25, 0.5, 0.75, 1], (at) => quantile(values, at))).toStrictEqual([
      10, 10, 20, 30, 40,
    ]);
    expect(quantile([], 0.5)).toBeNull();
  });
});

describe("pageScoreTable", () => {
  const lines = pageScoreTable([
    row(10, 20, 100),
    row(30, 60, 100),
    row(20, 59, 50),
    row(90, 100, 100),
    row(null, 75, null),
    row(50, null, null),
  ]);

  it("counts the outcomes, the bands and the pages with 100 percent in a category", () => {
    expect(lines).toContain("| incomplete | 1 | 0 |");
    expect(lines).toContain("| not_measurable | 0 | 1 |");
    expect(lines).toContain("| scored | 5 | 5 |");
    expect(lines).toContain("| 90 to 100 | 1 (20%) | 1 (20%) | 1 (20%) |");
    expect(lines).toContain("| 75 to 89 | 0 (0%) | 1 (20%) | 1 (20%) |");
    expect(lines).toContain("| 60 to 74 | 0 (0%) | 1 (20%) | 1 (20%) |");
    expect(lines).toContain("| 40 to 59 | 1 (20%) | 1 (20%) | 1 (20%) |");
    expect(lines).toContain("| 0 to 39 | 3 (60%) | 1 (20%) | 1 (20%) |");
    expect(lines).toContain("| access_discovery | 4 (80%) | 3 (75%) | 100 |");
  });

  it("correlates the rows that have both scores", () => {
    expect(lines).toContain(
      "| Rank correlation with the site score |  | 1.00 (n = 4) | 1.00 (n = 4) |",
    );
  });

  it("rounds a share half up", () => {
    const rows = Arr.makeBy(40, (index) => row(null, index < 23 ? 95 : 50, null));
    expect(pageScoreTable(rows)).toContain("| 90 to 100 | 0 | 23 (58%) | 23 (58%) |");
  });

  it("holds no site name", () => {
    expect(Arr.join(lines, "\n")).not.toContain("private-name");
  });
});

const decodeReport = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      rows: Schema.Array(
        Schema.Struct({
          site: Schema.String,
          site_outcome: Schema.String,
          site_score: Schema.NullOr(Schema.Finite),
          page_outcome: Schema.String,
          page_score: Schema.NullOr(Schema.Finite),
          score_without_access: Schema.NullOr(Schema.Finite),
          page_gaps: Schema.Finite,
        }),
      ),
    }),
  ),
);

describe("pnpm page-score:measure", () => {
  const run = Command.runWith(pageScoreCommand, { version: "1.0.0" });

  it.effect(
    "prints counts only, and writes the values of each recording to --out",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const out = path.join(yield* fs.makeTempDirectoryScoped(), "rows.json");
        yield* run([recordings, "--trust-loopback", "--max-body-size", "50000", "--out", out]);
        const text = Arr.join(Arr.map(yield* TestConsole.logLines, String), "\n");
        expect(text).toMatch(/^Recordings: 2\./);
        expect(text).not.toContain("fixture-site");
        expect(text).not.toContain(out);
        const { rows } = yield* decodeReport(yield* fs.readFileString(out));
        expect(Arr.map(rows, ({ site }) => site)).toStrictEqual(["closing-site", "fixture-site"]);
        const scored = Arr.filter(rows, ({ page_outcome }) => page_outcome === "scored");
        expect(scored.length).toBeGreaterThan(0);
        for (const { page_score, score_without_access } of scored) {
          expect(page_score).not.toBeNull();
          expect(score_without_access).not.toBeNull();
        }
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    60_000,
  );

  it.effect(
    "takes no answer of another request for the retry of the page, and applies both rules",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* fs.makeTempDirectoryScoped();
        const recording = yield* fs.readFileString(`${recordings}/fixture-site/recording.json`);
        // The first response in the file is the response of the page.
        const variants = {
          missing: Str.replace(recording, /"status": ?200/, '"status": 404'),
          noindex: Str.replace(recording, /\[\s*"date"/, '["x-robots-tag", "noindex"], ["date"'),
        };
        for (const [name, content] of Rec.toEntries(variants)) {
          expect(content).not.toBe(recording);
          yield* fs.copy(`${recordings}/fixture-site`, path.join(folder, name));
          yield* fs.writeFileString(path.join(folder, name, "recording.json"), content);
        }
        const out = path.join(yield* fs.makeTempDirectoryScoped(), "rows.json");
        yield* run([folder, "--trust-loopback", "--max-body-size", "50000", "--out", out]);
        const { rows } = yield* decodeReport(yield* fs.readFileString(out));
        const [missing, noindex] = rows;
        expect(missing).toMatchObject({
          site: "missing",
          site_outcome: "not_measurable",
          site_score: null,
          page_outcome: "not_measurable",
          page_score: null,
        });
        expect(missing?.page_gaps).toBeGreaterThan(0);
        // 1.2 fails: Access and discovery loses points, and the alternative rule ignores it.
        expect(noindex).toMatchObject({ page_score: 82, score_without_access: 100 });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    60_000,
  );

  it.effect("replaces the file of --out, so a hard link in another folder gets no values", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* fs.makeTempDirectoryScoped();
      const out = path.join(folder, "rows.json");
      const other = path.join(folder, "other.json");
      yield* fs.writeFileString(other, "old");
      yield* fs.link(other, out);
      yield* run([recordings, "--trust-loopback", "--out", out]);
      expect(yield* fs.readFileString(other)).toBe("old");
      expect(yield* decodeReport(yield* fs.readFileString(out))).toHaveProperty("rows");
      expect((yield* fs.stat(out)).mode & 0o777).toBe(0o600);
      expect(Arr.sort(yield* fs.readDirectory(folder), Order.String)).toStrictEqual([
        "other.json",
        "rows.json",
      ]);
      // A folder is no file: the failure has no path.
      const failure = yield* run([recordings, "--trust-loopback", "--out", folder]).pipe(
        Effect.flip,
      );
      expect(failure).toMatchObject({
        _tag: "@isagentready/scan-tool/PageScoreUsageError",
        message: "Cannot write the file of the values.",
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses an unusable folder without its path in the message", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const empty = yield* fs.makeTempDirectoryScoped();
      for (const [folder, message] of [
        [empty, "The folder holds no scan recording."],
        [`${empty}/none`, "Cannot read the folder of the recordings."],
        [`${recordings}/fixture-site`, "The folder holds no scan recording."],
      ] as const) {
        expect(yield* run([folder]).pipe(Effect.flip)).toMatchObject({
          _tag: "@isagentready/scan-tool/PageScoreUsageError",
          message,
        });
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses a report path that reaches the repository, also through a link", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const outside = yield* fs.makeTempDirectoryScoped();
      const directory = path.join(outside, "directory");
      const file = path.join(outside, "file.json");
      yield* fs.symlink(recordings, directory);
      yield* fs.symlink(`${recordings}/rows.json`, file);
      for (const out of [
        `${recordings}/rows.json`,
        path.relative(process.cwd(), `${recordings}/rows.json`),
        path.join(directory, "rows.json"),
        file,
      ]) {
        expect(yield* run([recordings, "--out", out]).pipe(Effect.flip), out).toMatchObject({
          _tag: "@isagentready/scan-tool/PageScoreUsageError",
          message: expect.stringContaining("outside the repository"),
        });
        expect(yield* fs.exists(`${recordings}/rows.json`)).toBe(false);
      }
      expect(
        yield* run([recordings, "--out", path.join(outside, "none", "rows.json")]).pipe(
          Effect.flip,
        ),
      ).toMatchObject({ message: "The folder of the report does not exist." });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
