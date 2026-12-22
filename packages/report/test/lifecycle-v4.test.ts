/**
 * The lifecycle of each checkpoint in report contract 4.0 against the
 * decision list of methodology `2027-01`
 * (docs/architecture/methodology-2027-01.md).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { methodology202701, version202701 } from "@isagentready/scanner/methodology-2027-01";
import decisions from "../../../docs/architecture/methodology-2027-01.md?raw";
import { buildV4 } from "../src/v4.ts";
import { builder, catalog } from "./support/builder.ts";
import { scan2027 } from "./support/scan-2027.ts";
import { catalogTexts } from "./support/texts.ts";

/** The trimmed cells of a table row. */
const cellsOf = (line: string): ReadonlyArray<string> =>
  Arr.map(Str.split(Str.trim(line), "|").slice(1, -1), Str.trim);

/** The header of the current table, and the changed ids so far. */
interface Scan {
  readonly header: ReadonlyArray<string> | null;
  readonly ids: ReadonlyArray<string>;
}

const start: Scan = { header: null, ids: [] };

/** The ids of the table rows whose `Fate` column starts with `changed`. */
const changedIds: ReadonlyArray<string> = Arr.reduce(
  Str.split(decisions, "\n"),
  start,
  ({ header, ids }, line): Scan => {
    if (!Str.startsWith(Str.trim(line), "|")) {
      return { header: null, ids };
    }
    const cells = cellsOf(line);
    if (header === null) {
      return { header: cells, ids };
    }
    const fate = cells[header.indexOf("Fate")];
    const [id = ""] = cells;
    return {
      header,
      ids: fate !== undefined && /^changed\b/.test(fate) ? [...ids, id] : ids,
    };
  },
).ids;

/** A scan with each checkpoint and each usage preference. */
const scan = {
  ...scan2027(),
  training_exposure: {
    checks: Arr.flatMap(version202701.checkpoints, ({ id, role }) =>
      role === "usage_preference" ? [{ id, name: id, status: "found" }] : [],
    ),
  },
};

describe("report 4.0: the lifecycle of a checkpoint", () => {
  it("marks each checkpoint with a changed rule as revised in 2027-01", () => {
    const report = Result.getOrThrow(
      buildV4(builder, { texts: catalogTexts, catalog }, scan, "example.com", {
        locale: "en",
      }),
    );
    const checkpoints = [
      ...(report.access_gate.checkpoint === null ? [] : [report.access_gate.checkpoint]),
      ...Arr.flatMap(report.categories, (category) => category.checkpoints),
      ...Arr.flatMap(report.panels, (panel) => panel.checkpoints),
    ];
    const revised = Arr.flatMap(checkpoints, (checkpoint) => {
      expect([[], [methodology202701]]).toContainEqual(checkpoint.lifecycle.revised);
      return checkpoint.lifecycle.revised.length > 0 ? [checkpoint.checkpoint_id] : [];
    });
    const expected = Arr.flatMap(version202701.checkpoints, (rule) =>
      Arr.contains(changedIds, rule.id) ? [rule.stableId] : [],
    );
    expect(changedIds.length).toBeGreaterThan(0);
    expect(Arr.sort(revised, Str.Order)).toEqual(Arr.sort(expected, Str.Order));
  });
});
