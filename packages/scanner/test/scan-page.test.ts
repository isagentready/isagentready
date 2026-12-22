/** `scanPage`: the page score of a scan with a fake transport, from the fetch to the outcome. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { Fetcher, makeFetcher, type TransportResponse } from "../src/fetcher.ts";
import { version202701 } from "../src/methodology-2027-01.ts";
import { defaultCheckers, type ScanWithScoreOptions, scan, scanPage } from "../src/scanner.ts";
import { repeat } from "./support/text.ts";

const origin = "https://example.com";
const pageUrl = `${origin}/docs/start`;
const encoder = new TextEncoder();
const htmlHeaders = { "content-type": "text/html" };

const pageText = `<!DOCTYPE html><html lang="en"><head><title>Start with the example</title></head><body><main><h1>Start</h1><p>${repeat("Install the package. ", 30)}</p></main></body></html>`;

interface Page {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly text?: string;
}

const withSite = (page: Page, requests: Array<string> = []) => {
  const answer = (url: string): Page =>
    url === pageUrl
      ? { status: 200, headers: htmlHeaders, text: pageText, ...page }
      : url === `${origin}/robots.txt`
        ? {
            status: 200,
            headers: { "content-type": "text/plain" },
            text: "User-agent: *\nAllow: /",
          }
        : { status: 404, headers: htmlHeaders, text: "<h1>Error</h1>" };
  return Effect.provideService(
    Fetcher,
    makeFetcher({
      exchange: (request) =>
        Effect.sync((): TransportResponse => {
          requests.push(request.url);
          const { headers = {}, status = 200, text = "" } = answer(request.url);
          return { status, headers, body: encoder.encode(text), final_url: request.url };
        }),
      tcpReachable: () => Effect.succeed(true),
    }),
  );
};

const options: ScanWithScoreOptions = { homepageRetryDelayMillis: 0 };

describe("scanPage", () => {
  it.effect("scores a readable page, with the evidence of its page checkpoints", () =>
    Effect.gen(function* () {
      const result = yield* scanPage(pageUrl, options).pipe(withSite({}));
      expect(result.score.diagnostics).toStrictEqual([]);
      expect(result.score.outcome.status).toBe("scored");
      expect(result.score.page_score).not.toBeNull();
      const originIds = Arr.flatMap(version202701.checkpoints, ({ id, scope }) =>
        scope === "page" ? [] : [id],
      );
      const ids = Arr.flatMap(result.categories, ({ checkpoints }) =>
        Arr.map(checkpoints, ({ id }) => id),
      );
      expect(Arr.intersection(ids, originIds)).toStrictEqual([]);
    }),
  );

  it.effect.each([
    [404, {}, "<h1>Not found</h1>", "access_error"],
    [500, {}, "<h1>Error</h1>", "access_error"],
    [403, {}, "<h1>Forbidden</h1>", "access_blocked"],
    [
      403,
      { "cf-mitigated": "challenge", server: "cloudflare" },
      "<title>Just a moment...</title>",
      "access_challenge",
    ],
  ] as const)("is not measurable for a page with status %s and headers %o", (page) =>
    Effect.gen(function* () {
      const [status, headers, text, reason] = page;
      const result = yield* scanPage(pageUrl, options).pipe(
        withSite({ status, headers: { ...htmlHeaders, ...headers }, text }),
      );
      expect(result.score.outcome).toStrictEqual({ status: "not_measurable", reason });
      expect(result.score.page_score).toBeNull();
    }),
  );

  it.effect("is incomplete when a checker fails", () =>
    Effect.gen(function* () {
      const result = yield* scanPage(pageUrl, {
        ...options,
        checkers: Arr.map(defaultCheckers, (checker) =>
          checker.category === "semantics"
            ? { ...checker, check: () => Effect.die("a defect of the checker") }
            : checker,
        ),
      }).pipe(withSite({}));
      expect(result.score.outcome).toStrictEqual({
        status: "incomplete",
        reason: "checker_failed",
      });
    }),
  );

  it.effect("refuses a version without a page score before it sends a request", () =>
    Effect.gen(function* () {
      const requests: Array<string> = [];
      const failure = yield* scanPage(pageUrl, {
        ...options,
        methodologyVersion: "2026-10-30",
      }).pipe(withSite({}, requests), Effect.flip);
      expect(failure).toMatchObject({
        _tag: "@isagentready/scanner/PageScoreUnsupported",
        version: "2026-10-30",
      });
      expect(requests).toStrictEqual([]);
    }),
  );

  it.effect("leaves `scan` a site scan, with a grade", () =>
    Effect.gen(function* () {
      const result = yield* scan(pageUrl, options).pipe(withSite({}));
      expect(result.headline?.outcome.status).toBe("scored");
      expect(result.letter_grade).not.toBeNull();
      expect(result).not.toHaveProperty("target");
    }),
  );
});
