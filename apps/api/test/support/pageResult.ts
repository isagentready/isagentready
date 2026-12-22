/** The result of a real page scan of a page in memory, as the scan runner sends it. */
import type { PageScanResult } from "@isagentready/scan-runner/protocol";
import { Fetcher, makeFetcher } from "@isagentready/scanner/fetcher";
import { scanPage } from "@isagentready/scanner/scanner";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

const encoder = new TextEncoder();

const response = (url: string, status: number, type: string, text: string) => ({
  status,
  headers: { "content-type": type },
  body: encoder.encode(text),
  final_url: url,
});

export const pageResult = (url: string, status = 200): Effect.Effect<PageScanResult> =>
  Effect.gen(function* () {
    const { categories, final_url, methodology_version, score, training_exposure, waf_info } =
      yield* scanPage(url, { homepageRetryDelayMillis: 0 }).pipe(
        Effect.provideService(
          Fetcher,
          makeFetcher({
            exchange: (request) =>
              Effect.succeed(
                request.url === url
                  ? response(url, status, "text/html", "<h1>Start</h1><p>Text.</p>")
                  : Arr.contains(["/robots.txt"], new URL(request.url).pathname)
                    ? response(request.url, 200, "text/plain", "User-agent: *\nAllow: /")
                    : response(request.url, 404, "text/plain", "Not Found"),
              ),
            tcpReachable: () => Effect.succeed(true),
          }),
        ),
        Effect.orDie,
      );
    return {
      categories,
      training_exposure,
      waf_info,
      methodology_version,
      final_url,
      scores: {
        outcome: score.outcome,
        page_score: score.page_score,
        categories: score.categories,
        surfaces: score.surfaces,
        checkpoint_roles: {},
      },
    };
  });
