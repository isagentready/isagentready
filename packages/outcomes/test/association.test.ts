import * as DateTime from "effect/DateTime";
import { expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { analyze, type Metric } from "../src/Association.ts";
import fixture from "./fixtures/association.json" with { type: "json" };
const day = "2026-07-01";
const calendar = (offset: number): string =>
  DateTime.formatIsoDateUtc(DateTime.makeUnsafe(Date.UTC(2026, 6, 1 + offset)));
const metric = (offset: number, key: string, value: number): Metric => ({
  key,
  date: calendar(offset),
  value,
  source: "search_console",
  batch_id: "batch",
  scope: { host: "example.com" },
  source_timezone: "America/Los_Angeles",
  version: "1",
});
it("matches the Elixir coverage, daily averages, lower medians and source provenance", () => {
  for (const { count, key, seed, expected } of fixture) {
    const rows = Arr.map(
      Arr.filter(Arr.range(-28, count), (i) => i !== 0),
      (offset) =>
        metric(offset, key, seed === 0 && offset < 0 ? 0 : (Math.abs(offset + seed) % 5) * 2),
    );
    expect(analyze(day, rows)).toEqual(expected);
  }
});

it("preserves the Decimal JSON format of small median values and their delta", () => {
  const rows = Arr.map(
    Arr.filter(Arr.range(-21, 21), (i) => i !== 0),
    (offset) => metric(offset, "search_average_position", offset < 0 ? 1e-8 : 1e-7),
  );
  expect(analyze(day, rows).result?.metrics).toMatchObject([
    { before: "1E-8", after: "1E-7", absolute_delta: "9E-8" },
  ]);
});

it("requires coverage for each metric and reports the source versions", () => {
  const rows = Arr.map(
    Arr.filter(Arr.range(-21, 21), (i) => i !== 0),
    (offset) => metric(offset, "search_clicks", 4),
  );
  const scans = Arr.map([-1, 1], (offset) => ({
    id: String(offset),
    date: calendar(offset),
    methodology_version: "m1",
    profile_scores: {},
    checkpoints: {},
  }));
  expect(analyze(day, rows, scans)).toMatchObject({
    status: "available",
    result: {
      source_batch_ids: { search_console: ["batch"] },
      browser_evidence: { status: "compatible", probe_versions: [], evidence: [] },
    },
  });
  expect(analyze(day, [...rows, metric(1, "search_impressions", 4)]).status).toBe(
    "insufficient_coverage",
  );
  expect(analyze(day, [...rows, { ...metric(1, "search_clicks", 4), version: "2" }]).status).toBe(
    "source_version_mismatch",
  );
  expect(
    analyze(
      day,
      rows,
      Arr.map(scans, (s, i) => ({ ...s, methodology_version: String(i) })),
    ).status,
  ).toBe("methodology_version_mismatch");
});

it("excludes out-of-window values and lists all contributing imports in metric key order", () => {
  const rows = Arr.flatMap(Arr.range(-21, 21), (offset) => [
    metric(offset, "search_clicks", 2),
    { ...metric(offset, "search_impressions", 9), batch_id: "second" },
    metric(offset, "search_average_position", 5),
  ]);
  const result = analyze(day, [
    ...rows,
    metric(29, "search_clicks", 90),
    metric(-29, "search_clicks", 90),
  ]);
  expect(result.result).toMatchObject({
    source_batch_ids: { search_console: ["batch", "second"] },
    metrics: [
      { key: "search_average_position", before: 5, after: 5 },
      { key: "search_clicks", before: 2, after: 2 },
      { key: "search_impressions", before: 9, after: 9 },
    ],
  });
  for (const additional of [{ scope: { host: "other.example" } }, { source_timezone: "UTC" }]) {
    expect(
      analyze(day, [...rows, { ...metric(1, "search_clicks", 4), ...additional }]).status,
    ).toBe("source_version_mismatch");
  }
});

it("has no readiness for one-sided scans and excludes same-day scans from the comparison", () => {
  const scan = (offset: number) => ({
    id: String(offset),
    date: calendar(offset),
    methodology_version: "1",
    profile_scores: {},
    checkpoints: {},
  });
  for (const offset of [1, 0, -1]) {
    expect(analyze(day, [], [scan(offset)]).result).toMatchObject({
      readiness: null,
      browser_evidence: { status: "compatible", probe_versions: [], evidence: [] },
    });
  }
  expect(analyze(day, [], [scan(-1), scan(0), scan(1)]).result?.readiness).toMatchObject({
    before_scan_id: "-1",
    after_scan_id: "1",
  });
});
