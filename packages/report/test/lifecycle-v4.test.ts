/**
 * The lifecycle of each checkpoint in report contract 4.0 against the
 * decision list of methodology `2027-01`
 * (docs/architecture/methodology-2027-01.md).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import decisions from "../../../docs/architecture/methodology-2027-01.md?raw";
import { buildV4 } from "../src/v4.ts";
import { builder, catalog } from "./support/builder.ts";
import { scan2027 } from "./support/scan-2027.ts";
import { catalogTexts } from "./support/texts.ts";

/** The ids of the rows whose fate in the decision list is `changed`. */
const changedIds: ReadonlyArray<string> = Arr.flatMap(Str.split(decisions, "\n"), (line) => {
  if (!Str.startsWith(line, "| ")) {
    return [];
  }
  const [id = "", ...cells] = Arr.map(Str.split(line, "|").slice(1), Str.trim);
  return Arr.some(cells.slice(0, 3), (cell) => /^changed\b/.test(cell)) ? [id] : [];
});

describe("report 4.0: the lifecycle of a checkpoint", () => {
  it("marks each checkpoint with a changed rule as revised in 2027-01", () => {
    const report = Result.getOrThrow(
      buildV4(builder, { texts: catalogTexts, catalog }, scan2027(), "example.com", {
        locale: "en",
      }),
    );
    const checkpoints = [
      ...(report.access_gate.checkpoint === null ? [] : [report.access_gate.checkpoint]),
      ...Arr.flatMap(report.categories, (category) => category.checkpoints),
      ...Arr.flatMap(report.panels, (panel) => panel.checkpoints),
    ];
    const revised = Arr.flatMap(checkpoints, (checkpoint) =>
      checkpoint.lifecycle.revised.length > 0 ? [checkpoint.checkpoint_id] : [],
    );
    const expected = Arr.flatMap(version202701.checkpoints, (rule) =>
      Arr.contains(changedIds, rule.id) ? [rule.stableId] : [],
    );
    expect(changedIds.length).toBeGreaterThan(0);
    expect(Arr.sort(revised, Str.Order)).toEqual(Arr.sort(expected, Str.Order));
  });
});
