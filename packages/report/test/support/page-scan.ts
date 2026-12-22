/** Stored page scans for the tests of the page report: the real page scan of a page in memory. */
import { Fetcher, makeFetcher } from "@isagentready/scanner/fetcher";
import { type PageScanResult, scanPage } from "@isagentready/scanner/scanner";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { decodeStoredPageScan, type StoredPageScan } from "../../src/page/stored-page-scan.ts";

export const pageUrl = "https://example.com/docs/start";

interface Page {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly html?: string;
  readonly robots?: string;
}

const encoder = new TextEncoder();

/** The page document of a completed page scan, as the pipeline stores it. */
const documentOf = (result: PageScanResult) => ({
  schema: "page-scan-document/1",
  scan: {
    id: "33333333-3333-4333-8333-333333333333",
    domain: "example.com",
    url: result.url,
    final_url: result.final_url,
    path: new URL(result.url).pathname,
    status: "completed",
    methodology_version: result.methodology_version,
    outcome: result.score.outcome,
    page_score: result.score.page_score,
    category_scores: result.score.categories,
    surfaces: result.score.surfaces,
    completed_at: "2027-01-10T10:00:00.000000Z",
  },
  categories: Arr.map(result.categories, (category) => ({
    ...category,
    weight: 0,
    checkpoints: Arr.map(category.checkpoints, (checkpoint) => ({
      ...checkpoint,
      checkpoint_id: checkpoint.id,
    })),
  })),
  usage_preferences: result.training_exposure,
});

/** Scans `page` at `url` and reads its document. */
export const storedPage = (page: Page = {}, url = pageUrl): Effect.Effect<StoredPageScan> =>
  Effect.gen(function* () {
    const result = yield* scanPage(url, { homepageRetryDelayMillis: 0 }).pipe(
      Effect.provideService(
        Fetcher,
        makeFetcher({
          exchange: (request) =>
            Effect.sync(() => {
              const isRobots = request.url === "https://example.com/robots.txt";
              const text = isRobots
                ? (page.robots ?? "User-agent: *\nAllow: /")
                : (page.html ?? "<h1>Start</h1>");
              return {
                status: request.url === url ? (page.status ?? 200) : isRobots ? 200 : 404,
                headers: { "content-type": isRobots ? "text/plain" : "text/html", ...page.headers },
                body: encoder.encode(text),
                final_url: request.url,
              };
            }),
          tcpReachable: () => Effect.succeed(true),
        }),
      ),
      Effect.orDie,
    );
    return Result.getOrThrow(decodeStoredPageScan(documentOf(result)));
  });
