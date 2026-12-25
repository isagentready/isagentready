/**
 * `GET /pages/{locale}/compare?a=<domain>&b=<domain>`: the view model of the
 * compare page (`packages/rankings-page/src/compare-model.ts`). The web app
 * calls it through the service binding. Port of `CompareLive.handle_params/3`
 * and `load_comparison/3`.
 *
 * - An invalid domain, or the same domain twice, gives the form state with
 *   the error of each field, as the event `compare` of Phoenix.
 * - Two valid domains whose latest scans are both completed give the
 *   comparison. The Worker reads the two scan documents from R2.
 * - Otherwise the view gives the status of each latest scan. The page offers
 *   to start the missing scans; a GET never starts a scan.
 *
 * Status: 200 with the view, 404 for an unknown locale.
 */
import { Rankings } from "@isagentready/db/Rankings";
import { Scanning } from "@isagentready/db/Scanning";
import { buildCompare } from "./compareBuild.ts";
import type { CompareView, SideStatus } from "@isagentready/rankings-page/compare-model";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Option from "effect/Option";
import { loadDocument, pageBuilder } from "../reports/builder.ts";
import { catalogTexts } from "../reports/texts.ts";
import { compareTarget } from "../scans/target.ts";
import { type PageLocale, pageJson, pageLocale, pageNotFound, requestUrl } from "./pageRequest.ts";

type Locale = PageLocale;

const text = (locale: Locale, msgid: string): string =>
  catalogTexts.lookup("default", locale, msgid) || msgid;

type Checked =
  | { readonly domain: string; readonly value: string }
  | { readonly error: string; readonly value: string };

/** `validate_compare_domain/1`: the domain of a valid input, or the translated error. */
const check = (locale: Locale, input: string): Checked => {
  const target = compareTarget(input);
  return target.ok
    ? { domain: target.domain, value: target.value }
    : { error: text(locale, target.message), value: target.value };
};

const errorOf = (checked: Checked): string | null => ("error" in checked ? checked.error : null);

/** `validate_comparison_pair/2`. */
const validatePair = (
  locale: Locale,
  a: string,
  b: string,
): { readonly a: string; readonly b: string } | CompareView => {
  const left = check(locale, a);
  const right = check(locale, b);
  if ("domain" in left && "domain" in right) {
    return left.domain === right.domain
      ? {
          state: "select",
          domainA: left.value,
          domainB: right.value,
          errorA: null,
          errorB: text(locale, "Enter two different domains"),
        }
      : { a: left.domain, b: right.domain };
  }
  return {
    state: "select",
    domainA: left.value,
    domainB: right.value,
    errorA: errorOf(left),
    errorB: errorOf(right),
  };
};

/** The latest scan of a domain, in any state. */
const latest = (domain: string) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    return yield* scanning.latestScanByDomain(domain);
  });

const sideStatuses: ReadonlyArray<SideStatus> = [
  "pending",
  "running",
  "completed",
  "failed",
  "canceled",
];

const statusOf = (scan: Option.Option<{ readonly status: string }>): SideStatus =>
  Option.match(scan, {
    onNone: () => "none",
    onSome: ({ status }) =>
      Option.getOrElse(
        Arr.findFirst(sideStatuses, (known) => known === status),
        (): SideStatus => "none",
      ),
  });

type ScanRowOf<T> = T extends Option.Option<infer A> ? A : never;
type LatestScan = ScanRowOf<Effect.Success<ReturnType<typeof latest>>>;

/** The scan row when the latest scan is completed, else `null`. */
const completed = (scan: Option.Option<LatestScan>): LatestScan | null =>
  Option.isSome(scan) && scan.value.status === "completed" ? scan.value : null;

/**
 * The stored scan of a completed scan, from its R2 document. A completed scan
 * always has a document (d1-data-model.md, "R2 scan document"), so a missing
 * document is a defect.
 */
const storedScan = (scan: LatestScan) =>
  scan.document_sha256 === null
    ? Effect.die("a completed scan has no document")
    : Effect.map(loadDocument(scan.id, scan.document_sha256), (loaded) => loaded.scan);

/** The time and the place of a compared scan. */
const scanFacts = (scan: LatestScan) =>
  Effect.map(
    Effect.flatMap(Rankings, (rankings) => rankings.rankOf(scan.id)),
    (position) => ({
      completedAt: scan.completed_at,
      ...(Option.isSome(position)
        ? { position: { rank: position.value.rank, total: position.value.total } }
        : {}),
    }),
  );

/** The view of two valid domains: the status of the scans, or the comparison. */
const pairView = (locale: Locale, pair: { readonly a: string; readonly b: string }) =>
  Effect.gen(function* () {
    const [scanA, scanB] = yield* Effect.all([latest(pair.a), latest(pair.b)], {
      concurrency: "unbounded",
    });
    const rowA = completed(scanA);
    const rowB = completed(scanB);
    if (rowA === null || rowB === null) {
      const pending: CompareView = {
        state: "pending",
        a: { domain: pair.a, status: statusOf(scanA) },
        b: { domain: pair.b, status: statusOf(scanB) },
      };
      return pending;
    }
    const [a, b, factsA, factsB, dependencies] = yield* Effect.all(
      [storedScan(rowA), storedScan(rowB), scanFacts(rowA), scanFacts(rowB), pageBuilder(true)],
      { concurrency: "unbounded" },
    );
    const result = buildCompare({
      locale,
      ...dependencies,
      a: { domain: pair.a, scan: a },
      b: { domain: pair.b, scan: b },
    });
    return { ...result, a: { ...result.a, ...factsA }, b: { ...result.b, ...factsB } };
  });

const view = Effect.gen(function* () {
  const params = yield* HttpRouter.params;
  const locale = pageLocale(params["locale"]);
  if (locale === null) {
    return pageNotFound();
  }
  const url = yield* requestUrl;
  const raw = (key: string): string => url.searchParams.get(key) ?? "";
  const pair = validatePair(locale, raw("a"), raw("b"));
  return pageJson("state" in pair ? pair : yield* pairView(locale, pair));
}).pipe(Effect.orDie);

export const comparePageRoute = HttpRouter.add("GET", "/pages/:locale/compare", view);
