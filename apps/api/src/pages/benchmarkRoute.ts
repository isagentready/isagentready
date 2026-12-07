/**
 * `GET /pages/{locale}/benchmarks/state-of-agent-ready-web[/{version}]`:
 * the localized view model of the benchmark research pages. The web app calls
 * it through the service binding and renders the page.
 *
 * Status:
 * - Index route: 200 with `{ state: "empty" }` or the latest published report.
 * - Version route: 200 with the published report, or 404 when absent or draft.
 */
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { MAX_BENCHMARK_VERSION_LENGTH } from "@isagentready/rankings-page/benchmark-model";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { buildBenchmarkReport } from "./benchmarkBuild.ts";
import { pageJson, pageLocale, pageNotFound } from "./pageRequest.ts";

const validVersion = (value: string | undefined): string | null => {
  if (value === undefined) {
    return null;
  }
  if (
    value === "" ||
    Str.trim(value) !== value ||
    value.length > MAX_BENCHMARK_VERSION_LENGTH ||
    /\p{C}/u.test(value)
  ) {
    return null;
  }
  return value;
};

const latestView = Effect.gen(function* () {
  const params = yield* HttpRouter.params;
  const locale = pageLocale(params["locale"]);
  if (locale === null) {
    return pageNotFound();
  }
  const benchmarks = yield* Benchmarks;
  const report = yield* benchmarks.latestPublishedReport;
  return Option.match(report, {
    onNone: () => pageJson({ state: "empty" }),
    onSome: (row) => pageJson(buildBenchmarkReport(row, locale)),
  });
}).pipe(Effect.orDie);

const versionView = Effect.gen(function* () {
  const params = yield* HttpRouter.params;
  const locale = pageLocale(params["locale"]);
  const version = validVersion(params["version"]);
  if (locale === null || version === null) {
    return pageNotFound();
  }
  const benchmarks = yield* Benchmarks;
  const report = yield* benchmarks.getReportByVersion(version, "published");
  return Option.match(report, {
    onNone: () => pageNotFound(),
    onSome: (row) => pageJson(buildBenchmarkReport(row, locale)),
  });
}).pipe(Effect.orDie);

export const benchmarkPageRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/pages/:locale/benchmarks/state-of-agent-ready-web", latestView),
  HttpRouter.add("GET", "/pages/:locale/benchmarks/state-of-agent-ready-web/:version", versionView),
);
