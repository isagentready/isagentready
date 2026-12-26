import { describe, expect, it } from "@effect/vitest";
import { interpolate } from "../../src/messages.ts";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import type { TrainingExposure, TrainingExposureCheck } from "../../src/checkpoint.ts";
import { trainingExposureChecker } from "../../src/checkers/training-exposure.ts";
import { type FetchError, StubFailure, TransportError } from "../../src/fetch-errors.ts";
import { Fetcher, type FetcherShape, type TextResult } from "../../src/fetcher.ts";
import { limitCheckpoint, siteValueLimits, truncationMarker } from "../../src/site-values.ts";
import { makeStubFetcher } from "../support/stub-fetcher.ts";
import { expectLinearTimeEffect, scalingTestOptions } from "@isagentready/test-support/scaling";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";

type Answer<A> = { readonly ok: A } | FetchError | "raise";
type Route<A> = readonly [match: (url: string) => boolean, answer: Answer<A>];

const notFound = new StubFailure({ reason: "not_found" });
const timeout = new TransportError({ reason: "timeout" });

const answer = <A>(routes: ReadonlyArray<Route<A>>, url: string): Effect.Effect<A, FetchError> => {
  const route = Arr.findFirst(routes, ([match]) => match(url));
  const value = route._tag === "Some" ? route.value[1] : notFound;
  if (value === "raise") {
    return Effect.die(new StubFailure({ reason: "raise" }));
  }
  return "ok" in value ? Effect.succeed(value.ok) : Effect.fail(value);
};

/** The URL-matching test fetchers of the Elixir suite. */
const routedFetcher = (
  text: ReadonlyArray<Route<TextResult>>,
  json: ReadonlyArray<Route<Schema.Json>>,
): Layer.Layer<Fetcher> => {
  const base = makeStubFetcher().fetcher;
  const fetcher: FetcherShape = {
    ...base,
    fetchText: (url) => answer(text, url),
    fetchJson: (url) => answer(json, url),
  };
  return Layer.succeed(Fetcher, fetcher);
};

const has =
  (part: string) =>
  (url: string): boolean =>
    Str.includes(url, part);
const plain = (body: string, contentType = "text/plain"): { readonly ok: TextResult } => ({
  ok: {
    body,
    status: 200,
    content_type: contentType,
    headers: {},
    final_url: "https://example.com/",
  },
});

const collinfo: Route<Schema.Json> = [
  has("collinfo.json"),
  {
    ok: [
      {
        id: "CC-MAIN-2025-08",
        name: "February 2025 Index",
        "cdx-api": "https://index.commoncrawl.org/CC-MAIN-2025-08-index",
      },
    ],
  },
];

const fullProtection = routedFetcher(
  [
    [
      has("robots.txt"),
      plain(
        Arr.join(
          Arr.map(
            [
              "GPTBot",
              "CCBot",
              "Google-Extended",
              "Bytespider",
              "ClaudeBot",
              "meta-externalagent",
              "Amazonbot",
              "Applebot-Extended",
            ],
            (agent) => `User-agent: ${agent}\nDisallow: /\n`,
          ),
          "\n",
        ) + "\nUser-agent: *\nAllow: /\n",
      ),
    ],
    [
      has("ai.txt"),
      plain(
        "# AI Usage Policy\nThis website does not consent to AI training.\nContact: admin@example.com\n",
      ),
    ],
    [
      has("http-message-signatures-directory"),
      plain('{"keys": [{"alg": "ed25519", "kid": "key-1"}]}', "application/json"),
    ],
    [has("commoncrawl.org"), timeout],
  ],
  [
    collinfo,
    [has("CC-MAIN"), notFound],
    [
      has("tdmrep.json"),
      {
        ok: {
          policies: [
            {
              assigner: "https://example.com",
              permission: [{ type: "tdm", status: "not-allowed" }],
            },
          ],
        },
      },
    ],
  ],
);

const noProtectionText: ReadonlyArray<Route<TextResult>> = [
  [has("robots.txt"), plain("User-agent: *\nAllow: /\n")],
  [
    (url) => Str.includes(url, "commoncrawl.org") && Str.includes(url, "-index"),
    plain(
      '{"urlkey":"com,example)/","timestamp":"20250201120000","url":"https://example.com/","status":"200"}',
    ),
  ],
];
const noProtection = routedFetcher(noProtectionText, [collinfo]);

const mixedProtection = routedFetcher(
  [
    [
      has("robots.txt"),
      plain(
        "User-agent: GPTBot\nDisallow: /\n\nUser-agent: CCBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n",
      ),
    ],
    [(url) => Str.includes(url, "commoncrawl.org") && Str.includes(url, "-index"), plain("")],
  ],
  [collinfo],
);

const failing = routedFetcher([[() => true, timeout]], [[() => true, timeout]]);

const raisingTdmrep = routedFetcher(noProtectionText, [
  [(url) => url === "https://example.com/.well-known/tdmrep.json", "raise"],
  collinfo,
]);

const check = (layer: Layer.Layer<Fetcher>): Effect.Effect<TrainingExposure> =>
  trainingExposureChecker
    .check({
      url: "https://example.com",
      html: "",
      headers: {},
      includeCommonCrawl: true,
      rules: elixirCheckerRules("2026-10-30"),
    })
    .pipe(Effect.provide(layer));

const find = (result: TrainingExposure, id: string): TrainingExposureCheck => {
  const found = Arr.findFirst(result.checks, (item) => item.id === id);
  return found._tag === "Some" ? found.value : expect.unreachable(`check ${id} is missing`);
};

const resolved = (item: TrainingExposureCheck): string =>
  interpolate(item.details, item.details_bindings ?? {});

describe("check/4 result structure", () => {
  it.effect("returns expected map shape", () =>
    Effect.gen(function* () {
      const result = yield* check(noProtection);
      expect(result.checks).toHaveLength(5);
      expect(typeof result.summary).toBe("string");
      for (const item of result.checks) {
        expect(["found", "not_found", "partial", "unknown"]).toContain(item.status);
      }
    }),
  );

  it.effect("check IDs are te.1 through te.5", () =>
    Effect.gen(function* () {
      const result = yield* check(noProtection);
      expect(Arr.map(result.checks, (item) => item.id)).toEqual([
        "te.1",
        "te.2",
        "te.3",
        "te.4",
        "te.5",
      ]);
    }),
  );

  it.effect("skips Common Crawl when the scanner turns it off", () =>
    Effect.gen(function* () {
      const result = yield* trainingExposureChecker
        .check({
          url: "https://example.com",
          html: "",
          headers: {},
          includeCommonCrawl: false,
          rules: elixirCheckerRules("2026-10-30"),
        })
        .pipe(Effect.provide(noProtection));
      expect(find(result, "te.1")).toEqual({
        id: "te.1",
        name: "Common Crawl presence",
        status: "unknown",
        details: "Common Crawl presence was not checked during this scan.",
        extra: null,
      });
    }),
  );
});

describe("Common Crawl presence (te.1)", () => {
  it.effect("reports found when domain is in the index", () =>
    Effect.gen(function* () {
      const item = find(yield* check(noProtection), "te.1");
      expect(item.status).toBe("found");
      expect(item.details).toContain("Common Crawl");
      expect(item.extra).toEqual({ index: "CC-MAIN-2025-08", sample_url: "https://example.com/" });
      expect(item.details_bindings).toEqual({ index_id: "CC-MAIN-2025-08" });
    }),
  );

  it.effect("reports not_found when domain is not in the index", () =>
    Effect.gen(function* () {
      expect(find(yield* check(mixedProtection), "te.1").status).toBe("not_found");
    }),
  );

  it.effect("reports not_found when the index answers 404, and unknown for another status", () =>
    Effect.gen(function* () {
      const indexAnswers = (status: number) =>
        routedFetcher(
          [
            [has("robots.txt"), plain("User-agent: *\nAllow: /\n")],
            [
              (url) => Str.includes(url, "commoncrawl.org") && Str.includes(url, "-index"),
              { ok: { ...plain("").ok, status } },
            ],
          ],
          [collinfo],
        );
      expect(find(yield* check(indexAnswers(404)), "te.1").status).toBe("not_found");
      expect(find(yield* check(indexAnswers(503)), "te.1").status).toBe("unknown");
    }),
  );

  it.effect("reports unknown when API is unreachable", () =>
    Effect.gen(function* () {
      expect(find(yield* check(failing), "te.1").status).toBe("unknown");
    }),
  );
});

describe("training crawler blocking (te.2)", () => {
  it.effect("reports found when all training crawlers are blocked", () =>
    Effect.gen(function* () {
      const item = find(yield* check(fullProtection), "te.2");
      expect(item.status).toBe("found");
      expect(item.details).toContain("All");
      expect(item.details).toContain("blocked");
    }),
  );

  it.effect("reports not_found when no training crawlers are blocked", () =>
    Effect.gen(function* () {
      const item = find(yield* check(noProtection), "te.2");
      expect(item).toMatchObject({ status: "not_found", details_bindings: null });
      expect(item.details).toContain("No training crawlers are blocked");
    }),
  );

  it.effect("reports partial when some crawlers are blocked", () =>
    Effect.gen(function* () {
      const item = find(yield* check(mixedProtection), "te.2");
      expect(item.status).toBe("partial");
      expect(resolved(item)).toBe(
        "2 of 8 training crawlers blocked: CCBot, GPTBot. Still allowed: Amazonbot, Applebot-Extended, Bytespider, ClaudeBot, Google-Extended, meta-externalagent.",
      );
    }),
  );

  it.effect("includes blocked and allowed lists in extra", () =>
    Effect.gen(function* () {
      const item = find(yield* check(mixedProtection), "te.2");
      expect(item.extra).toEqual({
        blocked: ["CCBot", "GPTBot"],
        allowed: [
          "Amazonbot",
          "Applebot-Extended",
          "Bytespider",
          "ClaudeBot",
          "Google-Extended",
          "meta-externalagent",
        ],
      });
    }),
  );

  it.effect("handles missing robots.txt", () =>
    Effect.gen(function* () {
      const item = find(yield* check(failing), "te.2");
      expect(item.status).toBe("not_found");
      expect(item.details).toContain("No robots.txt");
    }),
  );
});

describe("TDMRep (te.3)", () => {
  it.effect("reports found when tdmrep.json exists with policies", () =>
    Effect.gen(function* () {
      const item = find(yield* check(fullProtection), "te.3");
      expect(item.status).toBe("found");
      expect(resolved(item)).toBe("TDMRep found with 1 policy. Assigners: https://example.com.");
    }),
  );

  it.effect("reports not_found when tdmrep.json is missing", () =>
    Effect.gen(function* () {
      const item = find(yield* check(noProtection), "te.3");
      expect(item.status).toBe("not_found");
      expect(item.details).toContain("No TDMRep file found");
    }),
  );
});

describe("ai.txt (te.4)", () => {
  it.effect("reports found when ai.txt exists with content", () =>
    Effect.gen(function* () {
      const item = find(yield* check(fullProtection), "te.4");
      expect(item.status).toBe("found");
      expect(item.details).toContain("ai.txt found");
      expect(item.extra).toEqual({ line_count: 4 });
    }),
  );

  it.effect("reports not_found when ai.txt is missing", () =>
    Effect.gen(function* () {
      expect(find(yield* check(noProtection), "te.4").status).toBe("not_found");
    }),
  );
});

describe("Web Bot Auth (te.5)", () => {
  it.effect("reports found when signature key directory is present", () =>
    Effect.gen(function* () {
      const item = find(yield* check(fullProtection), "te.5");
      expect(item.status).toBe("found");
      expect(item.details).toContain("Web Bot Auth");
    }),
  );

  it.effect("reports not_found when directory is missing", () =>
    Effect.gen(function* () {
      expect(find(yield* check(noProtection), "te.5").status).toBe("not_found");
    }),
  );

  it.effect("reports not_found when fetcher fails", () =>
    Effect.gen(function* () {
      expect(find(yield* check(failing), "te.5").status).toBe("not_found");
    }),
  );
});

describe("summary", () => {
  it.effect("all protections give a strong protection summary", () =>
    Effect.gen(function* () {
      expect((yield* check(fullProtection)).summary).toBe(
        "Strong AI training protections in place across all 3 protection mechanisms.",
      );
    }),
  );

  it.effect("no protections give a no protection summary", () =>
    Effect.gen(function* () {
      const summary = (yield* check(noProtection)).summary;
      expect(summary).toContain("No AI training protections detected");
      expect(summary).toContain("Common Crawl");
    }),
  );

  it.effect("mixed protections give a partial summary", () =>
    Effect.gen(function* () {
      expect((yield* check(mixedProtection)).summary).toBe(
        "1 of 3 AI training protection mechanisms active.",
      );
    }),
  );
});

describe("probe isolation", () => {
  it.effect("a crash in one probe becomes its own timeout result and keeps the others", () =>
    Effect.gen(function* () {
      const result = yield* check(raisingTdmrep);
      expect(Arr.map(result.checks, (item) => item.id)).toEqual([
        "te.1",
        "te.2",
        "te.3",
        "te.4",
        "te.5",
      ]);
      expect(find(result, "te.3")).toMatchObject({
        status: "unknown",
        details: "Check timed out.",
      });
      expect(find(result, "te.2").details).not.toBe("Check timed out.");
    }),
  );
});

describe("TDMRep assigners", () => {
  const tdmrep = (policies: Schema.Json): Layer.Layer<Fetcher> =>
    routedFetcher(noProtectionText, [collinfo, [has("tdmrep.json"), { ok: { policies } }]]);

  // Each expectation is `Enum.join(Enum.uniq(assigners), ", ")` on Elixir 1.20.5.
  it.effect("keeps a string and a number with the same text apart, as Elixir terms", () =>
    Effect.gen(function* () {
      const item = find(
        yield* check(tdmrep([{ assigner: "1" }, { assigner: 1 }, { assigner: "1" }])),
        "te.3",
      );
      expect(item.details_bindings?.["assigners"]).toBe("1, 1");
    }),
  );

  it.effect("prints a list as iodata", () =>
    Effect.gen(function* () {
      const item = find(
        yield* check(tdmrep([{ assigner: ["a", "b"] }, { assigner: [65, "b"] }])),
        "te.3",
      );
      expect(item.details_bindings?.["assigners"]).toBe("ab, Ab");
    }),
  );

  it.effect("keeps two lists apart when the text of one holds the key of the other", () =>
    Effect.gen(function* () {
      const item = find(
        yield* check(tdmrep([{ assigner: ["x", "y"] }, { assigner: ["x,string:y"] }])),
        "te.3",
      );
      expect(item.details_bindings?.["assigners"]).toBe("xy, x,string:y");
    }),
  );

  it.effect("removes duplicates of many assigners", () =>
    Effect.gen(function* () {
      const policies = Arr.map(Arr.range(1, 200), (index) => ({ assigner: `a${index % 100}` }));
      const item = find(yield* check(tdmrep(policies)), "te.3");
      expect(item.status).toBe("found");
    }),
  );

  it.effect(
    "removes duplicates of many assigners in linear time",
    () =>
      Effect.gen(function* () {
        const policies = (size: number) =>
          Arr.map(Arr.range(1, size), (index) => ({ assigner: `a${index % (size / 2)}` }));
        yield* expectLinearTimeEffect((scale) => check(tdmrep(policies(1_250 * scale))));
      }),
    scalingTestOptions,
  );

  it.effect("prints a deeply nested list as iodata without a stack overflow", () =>
    Effect.gen(function* () {
      let deep: Schema.Json = "a";
      for (let index = 0; index < 200_000; index += 1) {
        deep = [deep];
      }
      const item = find(yield* check(tdmrep([{ assigner: deep }, { assigner: deep }])), "te.3");
      expect(item.details_bindings?.["assigners"]).toBe("a");
    }),
  );

  it.effect("gives the timeout result for an assigner that Elixir cannot print", () =>
    Effect.gen(function* () {
      const item = find(yield* check(tdmrep([{ assigner: [true] }])), "te.3");
      expect(item).toMatchObject({ status: "unknown", details: "Check timed out." });
    }),
  );
});

describe("training exposure decisions", () => {
  const cc = (collections: Schema.Json, cdx: Answer<TextResult> = notFound): Layer.Layer<Fetcher> =>
    routedFetcher(
      [[has("-index?url="), cdx], ...noProtectionText.slice(0, 1)],
      [[has("collinfo.json"), { ok: collections }]],
    );
  const index = [{ "cdx-api": "https://index.commoncrawl.org/CC-MAIN-2025-08-index" }];

  it.effect.each([
    [["x"], "unknown", "Check timed out."],
    [[{}], "unknown", "Could not parse Common Crawl index identifier."],
    [[{ "cdx-api": 5 }], "unknown", "Check timed out."],
    [
      [{ "cdx-api": "https://index.commoncrawl.org/other" }],
      "unknown",
      "Could not parse Common Crawl index identifier.",
    ],
  ] as const)("reads the collection list %j", ([collections, status, details]) =>
    Effect.gen(function* () {
      expect(find(yield* check(cc(collections)), "te.1")).toMatchObject({ status, details });
    }),
  );

  it.effect.each<readonly [string, string]>([
    ["not json", "Could not parse Common Crawl index response."],
    ['{"timestamp":"1"}', "Could not parse Common Crawl index response."],
  ])("reads the CDX answer %j", ([body, details]) =>
    Effect.gen(function* () {
      expect(find(yield* check(cc(index, plain(body))), "te.1")).toMatchObject({
        status: "unknown",
        details,
      });
    }),
  );

  it.effect("finds a TDMRep file without policies", () =>
    Effect.gen(function* () {
      const layer = routedFetcher(noProtectionText, [
        collinfo,
        [has("tdmrep.json"), { ok: { policies: [] } }],
      ]);
      expect(find(yield* check(layer), "te.3")).toMatchObject({
        status: "found",
        extra: { policy_count: 0, policies: [] },
      });
    }),
  );

  const aiTxt = (body: string, contentType: string): Layer.Layer<Fetcher> =>
    routedFetcher([[has("ai.txt"), plain(body, contentType)], ...noProtectionText], [collinfo]);

  it.effect("rejects an ai.txt with an HTML content type", () =>
    Effect.gen(function* () {
      expect(find(yield* check(aiTxt("Disallow: training", "text/html")), "te.4")).toMatchObject({
        status: "not_found",
        details_bindings: { content_type: "text/html" },
      });
    }),
  );

  it.effect("rejects an ai.txt that is an HTML page", () =>
    Effect.gen(function* () {
      const item = find(yield* check(aiTxt("<!DOCTYPE html><p>x</p>", "text/plain")), "te.4");
      expect(item.status).toBe("not_found");
      expect(item.details).toContain("returned an HTML page");
    }),
  );

  const directory = (body: string): Layer.Layer<Fetcher> =>
    routedFetcher(
      [[has("http-message-signatures-directory"), plain(body)], ...noProtectionText],
      [collinfo],
    );

  it.effect.each<readonly [string, string]>([
    ["<html>keys</html>", "not_found"],
    ["<!doctype html>keys", "not_found"],
    ["x keys y", "found"],
    ["an RSA key", "found"],
    ["an rsa key", "not_found"],
    ["Ed25519 key", "found"],
    ["plain text", "not_found"],
    ["[]", "found"],
  ])("reads the signature directory %j as %s", ([body, status]) =>
    Effect.gen(function* () {
      expect(find(yield* check(directory(body)), "te.5").status).toBe(status);
    }),
  );
});

const isRecordValue = (
  value: Schema.Json | null,
): value is { readonly [key: string]: Schema.Json } =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

// Elixir has no limits on values from the site: this is a deliberate difference.
// The scanner applies `limitCheckpoint` to each check, so these tests apply it too.
describe("site value limits", () => {
  it.effect("keeps the first TDMRep policies and marks the cut", () =>
    Effect.gen(function* () {
      const policies = Arr.map(Arr.range(1, 10_000), (index) => ({ uid: `p${index}` }));
      const layer = routedFetcher(noProtectionText, [
        collinfo,
        [has("tdmrep.json"), { ok: { policies } }],
      ]);
      const item = limitCheckpoint(find(yield* check(layer), "te.3"));
      expect(item.extra).toMatchObject({ policy_count: 10_000 });
      const kept = isRecordValue(item.extra) ? item.extra["policies"] : undefined;
      expect(kept).toHaveLength(siteValueLimits.items + 1);
      expect(Arr.isArray(kept) ? kept[siteValueLimits.items] : undefined).toBe(truncationMarker);
    }),
  );

  it.effect("cuts a long ai.txt content type in the bindings", () =>
    Effect.gen(function* () {
      const contentType = `text/html; x=${Str.repeat("y", 5_000)}`;
      const layer = routedFetcher(
        [[has("ai.txt"), plain("Disallow: training", contentType)], ...noProtectionText],
        [collinfo],
      );
      const item = find(yield* check(layer), "te.4");
      // The checker leaves the limit to the scanner, so the limit runs once.
      expect(item.details_bindings).toEqual({ content_type: contentType });
      expect(limitCheckpoint(item).details_bindings).toEqual({
        content_type: `${Str.slice(contentType, 0, siteValueLimits.url)}${truncationMarker}`,
      });
    }),
  );
});

describe("the origin of the usage checks", () => {
  const wall = "https://host.test/login?next=https://example.com/";

  it.effect.each([
    ["a homepage on www", "2027-01", "https://www.example.com/", "www.example.com"],
    ["a page of another site", "2027-01", wall, "example.com"],
    ["the older methodology", "2026-10-30", "https://www.example.com/", "example.com"],
  ] as const)("is the site for %s", ([_name, version, finalUrl, expected]) =>
    Effect.gen(function* () {
      const asked = new Set<string>();
      const base = makeStubFetcher().fetcher;
      const fetcher: FetcherShape = {
        ...base,
        fetchText: (url) =>
          Effect.suspend(() => {
            asked.add(new URL(url).host);
            return Effect.fail(notFound);
          }),
      };
      yield* trainingExposureChecker
        .check({
          url: "https://example.com",
          finalUrl,
          html: "",
          headers: {},
          includeCommonCrawl: false,
          rules: version === "2027-01" ? checkerRules202701 : elixirCheckerRules(version),
        })
        .pipe(Effect.provideService(Fetcher, fetcher));
      expect([...asked]).toEqual([expected]);
    }),
  );
});
