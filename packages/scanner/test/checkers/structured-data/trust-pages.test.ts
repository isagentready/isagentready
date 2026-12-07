/** Port of `test/isagentready/scanning/checkers/structured_data/trust_pages_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Str from "effect/String";
import {
  trustPageCandidates,
  trustPagesCheckpoint,
} from "../../../src/checkers/structured-data/trust-pages.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { TransportError } from "../../../src/fetch-errors.ts";
import type { PageResult } from "../../../src/fetcher.ts";
import { makeStubFetcher, page as pageResult } from "../../support/stub-fetcher.ts";
import { check, checkpointOf, elementsOf } from "./support.ts";

const base = "https://example.com";
const longText = Str.repeat("Real content about the company. ", 30);

const contentPage = (url: string, text: string): PageResult =>
  pageResult(`<html><body><main><h1>Title</h1><p>${text}</p></main></body></html>`, {
    final_url: url,
  });

const allPagesFetcher = () =>
  makeStubFetcher({
    pageSameOrigin: {
      "https://example.com/en/over-ons": contentPage("https://example.com/en/over-ons", longText),
      "https://example.com/en/contact": contentPage("https://example.com/en/contact", longText),
      "https://example.com/privacy": contentPage("https://example.com/privacy", longText),
    },
  });

const run = (
  url: string,
  html: string,
  fetcher: Parameters<typeof trustPagesCheckpoint>[3],
): Effect.Effect<Checkpoint> => trustPagesCheckpoint(url, html, elementsOf(html), fetcher);

describe("TrustPages", () => {
  it("discovers localized links from the home page and falls back to conventional paths", () => {
    const html = `<html><body>
  <a href="/en/over-ons">Over ons</a>
  <a href="/en/contact#form">Contact</a>
  <a href="https://other.example/privacy">External privacy</a>
</body></html>`;
    expect(trustPageCandidates(base, elementsOf(html))).toEqual([
      { kind: "about", url: "https://example.com/en/over-ons" },
      { kind: "contact", url: "https://example.com/en/contact" },
      { kind: "privacy", url: "https://example.com/privacy" },
    ]);
  });

  it("matches localized and nested paths, case-insensitively, and drops unusable links", () => {
    const html = Arr.join(
      Arr.map(
        [
          "https://user@example.com/about",
          `/${Str.repeat("a", 2100)}/about`,
          "/Wie-Zijn-Wij/",
          "/kontakt?x=1",
          "/legal/privacy",
        ],
        (href) => `<a href="${href}">x</a>`,
      ),
      "",
    );
    expect(trustPageCandidates(base, elementsOf(html))).toEqual([
      { kind: "about", url: "https://example.com/Wie-Zijn-Wij/" },
      { kind: "contact", url: "https://example.com/kontakt?x=1" },
      { kind: "privacy", url: "https://example.com/legal/privacy" },
    ]);
  });

  it.effect("passes when all three pages have substantive content", () =>
    Effect.gen(function* () {
      const html = '<a href="/en/over-ons">About</a><a href="/en/contact">Contact</a>';
      const item = yield* run(base, html, allPagesFetcher().fetcher);
      expect([item.id, item.status, item.score, item.max_score]).toEqual(["2.9", "pass", 10, 10]);
      expect(item.reason_code).toBeNull();
      expect(item.recommendation).toBeNull();
      expect(item.details).toBe(
        "About, contact and privacy pages are reachable with substantive content.",
      );
      const pages = item.evidence?.["pages"];
      expect(Arr.isArray(pages) ? pages : []).toEqual(
        Arr.map(["about", "contact", "privacy"], (kind) =>
          expect.objectContaining({ kind, outcome: expect.stringMatching(/^ok/) }),
        ),
      );
      expect(item.details_bindings?.["checked"]).toBe(
        `about=https://example.com/en/over-ons (ok, ${longText.length + 5} chars), contact=https://example.com/en/contact (ok, ${longText.length + 5} chars), privacy=https://example.com/privacy (ok, ${longText.length + 5} chars)`,
      );
    }),
  );

  it.effect("fails and names the missing pages when content is thin or absent", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: {
          "https://example.com/about": pageResult("<p>Short</p>", {
            final_url: "https://example.com/about",
          }),
          "https://example.com/contact": pageResult("", {
            status: 404,
            final_url: "https://example.com/contact",
          }),
        },
      });
      const item = yield* run(base, "", stub.fetcher);
      expect([item.status, item.score, item.reason_code]).toEqual([
        "fail",
        0,
        "trust_pages_missing",
      ]);
      expect(item.details_bindings?.["missing"]).toBe("about, contact, privacy");
      expect(item.details_bindings?.["verified"]).toBe("none");
      expect(item.recommendation).toContain("/privacy");
      expect(item.details_bindings?.["checked"]).toBe(
        "about=https://example.com/about (thin, 5 chars), contact=https://example.com/contact (http 404), privacy=https://example.com/privacy (not_found)",
      );
      expect(item.observed).toEqual({ verified: [], missing: ["about", "contact", "privacy"] });
    }),
  );

  it.effect("treats a redirect to the home page or the home page body as a soft 404", () =>
    Effect.gen(function* () {
      const home = `<html><body><h1>Home</h1><p>${Str.repeat("Home page copy. ", 60)}</p></body></html>`;
      const stub = makeStubFetcher({
        pageSameOrigin: {
          "https://example.com/contact": pageResult(home, { final_url: "https://example.com/en/" }),
          "https://example.com/privacy": pageResult(home, {
            final_url: "https://example.com/privacy",
          }),
          "https://example.com/about": pageResult(`<p>${Str.repeat("About us. ", 80)}</p>`, {
            final_url: "https://example.com/about",
          }),
        },
      });
      const item = yield* run(base, home, stub.fetcher);
      expect([item.status, item.score, item.reason_code]).toEqual([
        "partial",
        3,
        "trust_pages_incomplete",
      ]);
      expect(item.details_bindings?.["verified"]).toBe("about");
      expect(item.details_bindings?.["checked"]).toContain(
        "contact=https://example.com/contact (soft_404)",
      );
      expect(item.details_bindings?.["checked"]).toContain(
        "privacy=https://example.com/privacy (soft_404)",
      );
    }),
  );

  it.effect("verifies a page with exactly 500 visible characters and not one with 499", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: {
          "https://example.com/about": pageResult(`<p>${Str.repeat("a", 500)}</p>`, {
            final_url: "https://example.com/about",
          }),
          "https://example.com/contact": pageResult(`<p>${Str.repeat("a", 499)}</p>`, {
            final_url: "https://example.com/contact",
          }),
        },
      });
      const item = yield* run(base, "", stub.fetcher);
      const checked = item.details_bindings?.["checked"];
      expect(checked).toContain("about=https://example.com/about (ok, 500 chars)");
      expect(checked).toContain("contact=https://example.com/contact (thin, 499 chars)");
    }),
  );

  it.effect("reads an empty page as thin when the home page has no text either", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: {
          "https://example.com/about": pageResult("", { final_url: "https://example.com/about" }),
        },
      });
      const item = yield* run(base, "", stub.fetcher);
      expect(item.details_bindings?.["checked"]).toContain("(thin, 0 chars)");
    }),
  );

  it.effect("scores two verified pages as partial 7", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: {
          "https://example.com/about": contentPage("https://example.com/about", longText),
          "https://example.com/contact": contentPage("https://example.com/contact", longText),
        },
      });
      const item = yield* run(base, "", stub.fetcher);
      expect([item.status, item.score]).toEqual(["partial", 7]);
      expect(item.details_bindings?.["missing"]).toBe("privacy");
    }),
  );

  it.effect("rejects a cross-origin final URL and reports a transport error with inspect/1", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: {
          "https://example.com/about": contentPage("https://other.example/about", longText),
          "https://example.com/contact": new TransportError({ reason: "econnrefused" }),
        },
      });
      const item = yield* run(base, "", stub.fetcher);
      expect(item.details_bindings?.["checked"]).toBe(
        "about=https://example.com/about (cross_origin), contact=https://example.com/contact (%Req.TransportError{reason: :econnrefused}), privacy=https://example.com/privacy (not_found)",
      );
    }),
  );

  it.effect("falls back to fetch_page and reports an unsupported fetcher", () =>
    Effect.gen(function* () {
      const fallback = makeStubFetcher({
        unsupported: ["fetchPageSameOrigin"],
        page: { "https://example.com/about": contentPage("https://example.com/about", longText) },
      });
      const item = yield* run(base, "", fallback.fetcher);
      expect(item.details_bindings?.["verified"]).toBe("about");
      expect(fallback.count("fetchPage", "https://example.com/about")).toBe(1);

      const none = makeStubFetcher({ unsupported: ["fetchPageSameOrigin", "fetchPage"] });
      const failed = yield* run(base, "", none.fetcher);
      expect(failed.details_bindings?.["checked"]).toContain("(unsupported_fetcher_operation)");
    }),
  );

  it.effect("gives timeout for a page that does not answer within five seconds", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        pageSameOrigin: {
          "https://example.com/about": Effect.never,
          "https://example.com/contact": contentPage("https://example.com/contact", longText),
        },
      });
      const fiber = yield* Effect.forkChild(trustPagesCheckpoint(base, "", [], stub.fetcher));
      yield* TestClock.adjust(5_000);
      const item = yield* Fiber.join(fiber);
      expect(item.details_bindings?.["checked"]).toContain(
        "about=https://example.com/about (timeout)",
      );
      expect(item.details_bindings?.["verified"]).toBe("contact");
    }),
  );

  it.effect("skips when no fetcher is available", () =>
    Effect.gen(function* () {
      const item = yield* run(base, "", undefined);
      expect([item.status, item.max_score]).toEqual(["skip", 0]);
      expect(item.details_bindings).toEqual({ reason: "fetcher_unavailable" });
    }),
  );

  it("the structured data checker emits 2.9 as a skip without a fetcher and scores it with one", () => {
    expect(checkpointOf(check(base, ""), "2.9")?.status).toBe("skip");
    const html = '<a href="/en/over-ons">About</a><a href="/en/contact">Contact</a>';
    const withFetcher = checkpointOf(check(base, html, allPagesFetcher().fetcher), "2.9");
    expect([withFetcher?.status, withFetcher?.score]).toEqual(["pass", 10]);
  });
});
