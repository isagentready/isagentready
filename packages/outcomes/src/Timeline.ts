import * as Rec from "effect/Record";
import { Outcomes } from "@isagentready/db/Outcomes";
import type { OutcomeImportBatchRow } from "@isagentready/db/Rows";
import { actorSiteId, type SiteActor } from "@isagentready/db/SiteActor";
import { parseIsoDate } from "@isagentready/scanner/iso8601";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { analyze } from "./Association.ts";
import { describeDiscoverability } from "./ProbeComparisons.ts";
import { iso, timelineMetrics, timelineProbes, timelineScans } from "./TimelineEvidence.ts";
import { OutcomeNotFound } from "./Imports.ts";

const msDay = 86_400_000;
const date = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u));
const query = Schema.Struct({
  dateFrom: Schema.optionalKey(date),
  dateTo: Schema.optionalKey(date),
  batchIds: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMaxLength(36))).check(Schema.isMaxLength(100)),
  ),
  fallbackToLatestBatch: Schema.optionalKey(Schema.Boolean),
});
export class TimelineRefused extends Schema.TaggedError<TimelineRefused>()(
  "@isagentready/outcomes/TimelineRefused",
  {
    reason: Schema.Literals([
      "invalid_date_range",
      "overlapping_selected_batches",
      "invalid_query",
    ]),
  },
) {}
const pacific = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Los_Angeles",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export const sourceCalendarDate = (at: number, zone: string): string =>
  zone === "America/Los_Angeles"
    ? pacific.format(at)
    : DateTime.formatIsoDateUtc(DateTime.makeUnsafe(at));

const selectRange = (from: string, to: string) => {
  if (!parseIsoDate(from).ok || !parseIsoDate(to).ok) return null;
  const start = Date.parse(from);
  const end = Date.parse(to) + msDay;
  return end > start && end - start <= 550 * msDay ? { from, to, start, end } : null;
};
const batchSummary = (b: OutcomeImportBatchRow) =>
  ({
    id: b.id,
    source_type: b.source_type,
    date_from: b.source_date_from,
    date_to: b.source_date_to,
    source_timezone: b.source_timezone,
    source_scope: b.source_scope,
    provenance:
      b.source_type === "crawler_log"
        ? "owner_uploaded_canonical_crawler_log"
        : "owner_uploaded_search_console_csv",
    retention_expires_at: iso(b.retention_expires_at),
  }) as const;
const selectBatches = (
  siteId: string,
  rawIds: ReadonlyArray<string>,
  range: { from: string; to: string },
) =>
  Effect.gen(function* () {
    const outcomes = yield* Outcomes;
    const ids = [...new Set(Arr.map(rawIds, Str.toLowerCase))];
    if (!Arr.every(ids, Schema.is(Schema.String.check(Schema.isUUID()))))
      return yield* new OutcomeNotFound();
    const selected = ids.length
      ? yield* outcomes.batchesByIds(siteId, ids)
      : yield* outcomes.coveringBatches(siteId, range.from, range.to);
    if (ids.length && selected.length !== ids.length) return yield* new OutcomeNotFound();
    if (new Set(Arr.map(selected, (b) => b.source_type)).size !== selected.length)
      return yield* new TimelineRefused({ reason: "overlapping_selected_batches" });
    return { selected, explicit: ids.length > 0 };
  });

const requestedRange = (opts: typeof query.Type, now: number) =>
  Effect.gen(function* () {
    const to = opts.dateTo ?? sourceCalendarDate(now, "UTC");
    if (!parseIsoDate(to).ok) return yield* new TimelineRefused({ reason: "invalid_date_range" });
    const range = selectRange(
      opts.dateFrom ?? sourceCalendarDate(Date.parse(to) - 89 * msDay, "UTC"),
      to,
    );
    if (!range) return yield* new TimelineRefused({ reason: "invalid_date_range" });
    return range;
  });

const selection = (siteId: string, options: unknown, now: number) =>
  Effect.gen(function* () {
    const outcomes = yield* Outcomes;
    const opts = yield* Schema.decodeUnknownEffect(query)(options).pipe(
      Effect.mapError(() => new TimelineRefused({ reason: "invalid_query" })),
    );
    let range = yield* requestedRange(opts, now);
    const { explicit, selected: matches } = yield* selectBatches(
      siteId,
      opts.batchIds ?? [],
      range,
    );
    let selected = matches;
    let available = yield* outcomes.availableBatches(siteId, range.from, range.to);
    const latest = available[0];
    if (opts.fallbackToLatestBatch && !explicit && !selected.length && latest) {
      const fallbackRange = selectRange(latest.source_date_from, latest.source_date_to);
      if (!fallbackRange) return yield* new TimelineRefused({ reason: "invalid_date_range" });
      range = fallbackRange;
      selected = [latest];
      available = yield* outcomes.availableBatches(siteId, range.from, range.to);
    }
    return { selected, available, range };
  });

const timeline = (actor: SiteActor, options: unknown) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const outcomes = yield* Outcomes;
    const siteId = actorSiteId(actor);
    const site = yield* outcomes
      .timelineSite(actor)
      .pipe(
        Effect.catchTag("@isagentready/db/BatchConflict", () => Effect.fail(new OutcomeNotFound())),
      );
    if (Option.isNone(site)) return yield* new OutcomeNotFound();
    const { selected, available, range } = yield* selection(siteId, options, now);
    const counts = yield* outcomes.overlappingBatchCounts(siteId, range.from, range.to);
    const metrics = yield* timelineMetrics(
      yield* outcomes.metrics(
        siteId,
        Arr.map(selected, (b) => b.id),
        range.from,
        range.to,
      ),
      selected,
    );
    const scans = yield* timelineScans(site.value.website_id, range.start, range.end);
    const probes = yield* timelineProbes(siteId, range.start, range.end);
    const events = yield* outcomes.interventions(siteId, range.start, range.end);
    const runs = yield* outcomes.monitoringRuns(siteId, range.start, range.end);
    const sources = [...metrics.groups].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const associationCache = new Map<string, ReturnType<typeof analyze>>();
    const probeCache = new Map<string, ReturnType<typeof describeDiscoverability>>();
    return {
      date_from: range.from,
      date_to: range.to,
      selected_batches: Arr.map(selected, batchSummary),
      available_batches: Arr.map(available, batchSummary),
      overlapping_batches: Rec.fromEntries(Arr.map(counts, (c) => [c.source_type, c.n > 1])),
      daily_metrics: metrics.daily,
      interventions: Arr.map(
        events,
        (e) =>
          ({
            id: e.id,
            occurred_at: iso(e.occurred_at),
            kind: e.kind,
            title: e.title,
            related_scan_id: e.related_scan_id,
            label: "intervention",
          }) as const,
      ),
      associations: Arr.flatMap(events, (e) =>
        Arr.map(sources, ([source, rows]) => {
          const day = sourceCalendarDate(e.occurred_at, rows[0]?.source_timezone ?? "UTC");
          const key = `${source}/${day}`;
          const result = associationCache.get(key) ?? analyze(day, rows, scans.evidence);
          associationCache.set(key, result);
          return { intervention_id: e.id, source, ...result };
        }),
      ),
      discoverability_associations: Arr.flatMap(events, (e) => {
        const day = sourceCalendarDate(e.occurred_at, "UTC");
        const comparisons = probeCache.get(day) ?? describeDiscoverability(day, probes.points);
        probeCache.set(day, comparisons);
        return Arr.map(
          comparisons,
          (c) => ({ ...c, intervention_id: e.id, source: "discoverability" }) as const,
        );
      }),
      discoverability_observations: probes.observations,
      discoverability_observations_meta: probes.meta,
      scans: scans.scans,
      monitoring_runs: Arr.map(
        runs,
        (r) =>
          ({
            id: r.id,
            scheduled_for: iso(r.scheduled_for),
            status: r.status,
            conclusion: r.conclusion,
            methodology_changed: r.methodology_changed,
            policy_id: r.policy_id,
            label: "observation",
          }) as const,
      ),
      interpretation: "observed_association_only",
      causal_claim: false,
      caveats: [
        "Search Console days use America/Los_Angeles while crawler logs use UTC.",
        "Seasonality, content, campaigns, platform changes, crawler infrastructure, measurement changes, or other factors may explain observed changes.",
      ],
    } as const;
  });
export const forSite = (actor: SiteActor, options: unknown = {}): ReturnType<typeof timeline> =>
  timeline(actor, options);
