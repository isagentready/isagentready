/**
 * The access gate (1.8, 2027-01) names the cause when the homepage fetch
 * fails with a recoverable error. The verdict stays the same: a fail with
 * `page_unreachable`, so the scan stays not measurable.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { discoveryChecker } from "../src/checkers/discovery.ts";
import {
  BodyTooLarge,
  type FetchError,
  InvalidResponse,
  RequestRefused,
  TransportError,
} from "../src/fetch-errors.ts";
import { runScan } from "../src/scanner.ts";
import { makeStubFetcher } from "./support/stub-fetcher.ts";

const url = "https://example.com";

const gateUnder = (version: string, error: FetchError) =>
  Effect.gen(function* () {
    const stub = makeStubFetcher({ page: { [url]: error } });
    const run = yield* runScan(url, {
      methodologyVersion: version,
      checkers: [discoveryChecker],
      homepageRetryDelayMillis: 0,
    }).pipe(Effect.provide(stub.layer), Effect.orDie);
    const checkpoints = Arr.flatMap(run.categories, (category) => category.checkpoints);
    return Arr.findFirst(checkpoints, (checkpoint) => checkpoint.id === "1.8").pipe((found) =>
      found._tag === "Some" ? found.value : undefined,
    );
  });

describe("the gate names the cause of a failed homepage fetch", () => {
  it.effect("names a page above the body limit, without the advice of a blocked page", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder("2027-01", new BodyTooLarge({ limit: 2_000_000 }));
      expect(gate).toMatchObject({
        status: "fail",
        reason_code: "page_unreachable",
        observed: { http_status: 0, page_failure: "body_too_large" },
        details_bindings: { limit: "2000000" },
        code_example: null,
      });
      expect(gate?.details).toContain("larger than");
    }),
  );

  it.effect("names a redirect from HTTPS to HTTP", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder(
        "2027-01",
        new RequestRefused({ reason: "redirect_downgrade" }),
      );
      expect(gate).toMatchObject({
        reason_code: "page_unreachable",
        observed: { page_failure: "redirect_downgrade" },
      });
      expect(gate?.details).toContain("HTTP");
    }),
  );

  it.effect("names a redirect loop or too many redirects", () =>
    Effect.gen(function* () {
      for (const reason of ["too_many_redirects", "redirect_loop"] as const) {
        const gate = yield* gateUnder("2027-01", new RequestRefused({ reason }));
        expect(gate?.observed).toMatchObject({ page_failure: "redirect_limit" });
      }
    }),
  );

  it.effect("names a failed TLS connection and a closed connection", () =>
    Effect.gen(function* () {
      const tls = yield* gateUnder("2027-01", new TransportError({ reason: "tls_error" }));
      const closed = yield* gateUnder("2027-01", new TransportError({ reason: "closed" }));
      expect(tls?.observed).toMatchObject({ page_failure: "tls_error" });
      expect(closed?.observed).toMatchObject({ page_failure: "connection_closed" });
      expect(tls?.details).not.toBe(closed?.details);
    }),
  );

  it.effect("names a response that the scanner cannot decode", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder(
        "2027-01",
        new InvalidResponse({ reason: "unsupported_content_encoding" }),
      );
      expect(gate?.observed).toMatchObject({ page_failure: "unreadable_response" });
      const broken = yield* gateUnder(
        "2027-01",
        new InvalidResponse({ reason: "invalid_content_encoding" }),
      );
      expect(broken?.observed).toMatchObject({ page_failure: "unreadable_response" });
      // The transport asks for `Accept-Encoding: identity`, so the advice does not allow gzip.
      expect(broken?.details).toContain("does not decode");
      expect(broken?.recommendation).toContain("identity");
      expect(broken?.recommendation).not.toContain("gzip");
    }),
  );

  it.effect("keeps the old rule: a pass without a cause", () =>
    Effect.gen(function* () {
      const gate = yield* gateUnder("2026-10-30", new BodyTooLarge({ limit: 2_000_000 }));
      expect(gate?.status).toBe("pass");
      expect(gate?.observed ?? {}).not.toHaveProperty("page_failure");
    }),
  );
});
