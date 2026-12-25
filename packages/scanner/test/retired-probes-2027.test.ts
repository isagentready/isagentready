import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { methodology202701 } from "../src/methodology-2027-01.ts";
import { scan } from "../src/scanner.ts";
import { makeStubFetcher, page } from "./support/stub-fetcher.ts";

const homepageHtml =
  "<!doctype html><html lang='en'><head><title>Example</title><meta name='description' content='Example site'></head><body><main><h1>Example</h1><p>Content for agents.</p><a href='/pricing'>Pricing</a></main></body></html>";

const retiredPaths = [
  "/AGENTS.md",
  "/pricing.md",
  "/.well-known/agents.json",
  "/agents.json",
  "/.well-known/http-message-signatures-directory",
];

const isRetiredUrl = (url: string): boolean =>
  Arr.some(retiredPaths, (path) => Str.endsWith(url, path));

describe("retired 2027-01 probes", () => {
  it.effect("does not fetch retired probe URLs for 1.11, 1.12, 4.6, or te.5 under 2027-01", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: {
          "https://example.com/": page(homepageHtml, {
            final_url: "https://example.com/",
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
        },
      });

      const result = yield* scan("https://example.com/", {
        methodologyVersion: methodology202701,
      }).pipe(Effect.provide(stub.layer));

      const hitRetired = Arr.filter(
        Arr.map(stub.calls, (call) => call.url),
        isRetiredUrl,
      );
      expect(hitRetired).toEqual([]);
      expect(result.methodology_version).toBe(methodology202701);
      expect(result.overall_score).not.toBeNull();
    }),
  );
});
