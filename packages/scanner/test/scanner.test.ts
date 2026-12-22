/**
 * Port of `test/isagentready/scanning/scanner_test.exs`: the WAF detection
 * cases and the orchestrator cases that do not need ported checkers. The
 * checkers here are test checkers.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import type { Checker, CheckerInput } from "../src/checker.ts";
import type { CategoryId, CategoryResult, Checkpoint } from "../src/checkpoint.ts";
import { RequestRefused, TransportError } from "../src/fetch-errors.ts";
import { Fetcher, FetcherConfigOverride } from "../src/fetcher.ts";
import {
  type ProgressEvent,
  maxDurationMillis,
  runScan,
  ScanFetchFailed,
  ScanProgress,
  verifiedApiEndpoint,
} from "../src/scanner.ts";
import { detectWaf, wafFromFetchError } from "../src/waf.ts";
import { makeStubFetcher, page, textResult } from "./support/stub-fetcher.ts";
import { repeat } from "./support/text.ts";
import { jsonSize } from "./support/json.ts";
import { checkpointJsonBytes, siteValueLimits, truncationMarker } from "../src/site-values.ts";
import * as Option from "effect/Option";

const html = `<!DOCTYPE html><html lang="en"><head><title>Example</title></head><body><main><h1>Example Site</h1></main></body></html>`;

const passing = (
  category: CategoryId,
  checkpoints: ReadonlyArray<Checkpoint> = [],
): CategoryResult => ({
  category,
  score: 1,
  max_score: 1,
  checkpoints: [
    { id: "x.1", name: "Check", status: "pass", score: 1, max_score: 1, details: "ok" },
    ...checkpoints,
  ],
});

const categories: ReadonlyArray<CategoryId> = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
];

/** Checkers that record their input and return a passing result. */
const recordingCheckers = (
  inputs: Array<CheckerInput>,
  overrides: Partial<Record<CategoryId, Checker["check"]>> = {},
): ReadonlyArray<Checker> =>
  Arr.map(categories, (category) => ({
    category,
    check:
      overrides[category] ??
      ((input) =>
        Effect.sync(() => {
          inputs.push(input);
          return passing(category);
        })),
  }));

const training = {
  check: () => Effect.succeed({ checks: [], summary: "No AI training protections detected." }),
};

describe("Scanner.detect_waf/1", () => {
  const cases: ReadonlyArray<
    readonly [
      string,
      number,
      Readonly<Record<string, string>>,
      string,
      string,
      string | undefined,
      string,
    ]
  > = [
    [
      "AWS WAF challenge",
      202,
      { "x-amzn-waf-action": "challenge" },
      "",
      "AWS WAF",
      "JavaScript challenge",
      "high",
    ],
    ["AWS WAF captcha", 202, { "x-amzn-waf-action": "captcha" }, "", "AWS WAF", "CAPTCHA", "high"],
    [
      "Cloudflare via cf-mitigated",
      403,
      { "cf-mitigated": "challenge", "cf-ray": "abc123" },
      "<html>challenge page</html>",
      "Cloudflare",
      undefined,
      "high",
    ],
    [
      "Cloudflare via cf-ray and a challenge body",
      403,
      { "cf-ray": "abc123" },
      `<html><div id="cf-challenge-running">Please wait</div></html>`,
      "Cloudflare",
      undefined,
      "high",
    ],
    [
      "Cloudflare via challenges.cloudflare.com",
      403,
      { "cf-ray": "abc123" },
      `<html><script src="https://challenges.cloudflare.com/turnstile"></script></html>`,
      "Cloudflare",
      undefined,
      "high",
    ],
    [
      "DataDome via x-datadome",
      403,
      { "x-datadome": "protected" },
      "<html>blocked</html>",
      "DataDome",
      undefined,
      "high",
    ],
    [
      "Imperva via x-iinfo",
      403,
      { "x-iinfo": "1-2-3" },
      "<html>blocked</html>",
      "Imperva",
      undefined,
      "high",
    ],
    [
      "Sucuri via server",
      403,
      { server: "Sucuri/Cloudproxy" },
      "<html>blocked</html>",
      "Sucuri",
      undefined,
      "high",
    ],
    [
      "Akamai via server",
      503,
      { server: "AkamaiGHost" },
      "<html>blocked</html>",
      "Akamai",
      undefined,
      "high",
    ],
    ["Kasada via x-kpsdk-ct", 429, { "x-kpsdk-ct": "cd_token" }, "", "Kasada", undefined, "high"],
    [
      "PerimeterX via _px cookie",
      403,
      { "set-cookie": "_px3=abc123; path=/; HttpOnly" },
      "<html>blocked</html>",
      "PerimeterX",
      undefined,
      "medium",
    ],
    [
      "DataDome via cookie",
      403,
      { "set-cookie": "datadome=abc; path=/" },
      "<html>blocked</html>",
      "DataDome",
      undefined,
      "medium",
    ],
    [
      "Imperva via incap_ses_ cookie",
      403,
      { "set-cookie": "incap_ses_123=abc; path=/" },
      "<html>blocked</html>",
      "Imperva",
      undefined,
      "medium",
    ],
    [
      "Akamai via _abck cookie",
      403,
      { "set-cookie": "_abck=abc123; path=/" },
      "<html>blocked</html>",
      "Akamai",
      undefined,
      "medium",
    ],
    [
      "Vercel Attack Challenge Mode",
      403,
      {},
      "<html><head><title>Vercel Security Checkpoint</title></head><body>Verifying...</body></html>",
      "Vercel",
      "JavaScript challenge",
      "high",
    ],
    [
      "reCAPTCHA",
      403,
      {},
      `<html><script src="https://www.google.com/recaptcha/api.js"></script></html>`,
      "reCAPTCHA",
      "CAPTCHA",
      "medium",
    ],
    [
      "hCaptcha",
      503,
      {},
      `<html><script src="https://js.hcaptcha.com/1/api.js"></script></html>`,
      "hCaptcha",
      "CAPTCHA",
      "medium",
    ],
    [
      "generic challenge with captcha",
      503,
      {},
      `<html><script src="captcha.js"></script></html>`,
      "Unknown",
      "Bot protection challenge",
      "medium",
    ],
    [
      "generic challenge with challenge.js",
      202,
      {},
      `<html><script src="challenge.js"></script></html>`,
      "Unknown",
      undefined,
      "medium",
    ],
  ];

  it.each(cases)("detects %s", (_name, status, headers, body, provider, type, confidence) => {
    const result = detectWaf({ status, headers, body });
    expect(result.detected).toBe(true);
    if (result.detected) {
      expect(result.provider).toBe(provider);
      expect(result.confidence).toBe(confidence);
      if (type !== undefined) {
        expect(result.type).toBe(type);
      }
    }
  });

  it("detects no WAF on a normal page, a large 403 or a 200 with a DataDome header", () => {
    expect(
      detectWaf({
        status: 200,
        headers: { "content-type": "text/html" },
        body: "<html><head><title>Normal</title></head><body><h1>Hello</h1></body></html>",
      }),
    ).toEqual({ detected: false });
    expect(detectWaf({ status: 403, headers: {}, body: repeat("x", 5000) })).toEqual({
      detected: false,
    });
    expect(
      detectWaf({
        status: 200,
        headers: { "x-datadome": "protected" },
        body: "<html><body>Normal page</body></html>",
      }),
    ).toEqual({ detected: false });
  });

  it("reads a connection reset of the page fetch as bot protection", () => {
    expect(wafFromFetchError(new TransportError({ reason: "closed" }))).toEqual({
      detected: true,
      provider: "Unknown",
      type: "Connection reset",
      confidence: "medium",
    });
    expect(wafFromFetchError(new TransportError({ reason: "tls_error" }))).toEqual({
      detected: false,
    });
  });
});

describe("Scanner.scan/2", () => {
  it.effect("returns all five categories in scoring order and the training exposure", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const inputs: Array<CheckerInput> = [];
      const result = yield* runScan("https://example.com", {
        methodologyVersion: "2026-10-30",
        checkers: recordingCheckers(inputs),
        trainingExposure: training,
      }).pipe(Effect.provide(stub.layer));
      expect(Arr.map(result.categories, (category) => category.category)).toEqual(categories);
      expect(result.training_exposure?.summary).toBe("No AI training protections detected.");
      expect(result.waf_info).toEqual({ detected: false });
      expect(result.methodology_version).toBe("2026-10-30");
      // Discovery runs last, after the other scored checkers.
      expect(Arr.map(inputs, (input) => input.completed.length)).toEqual([0, 1, 2, 3, 4]);
    }),
  );

  it.effect("passes the final URL to agent_protocols and the requested URL to the others", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: { "https://example.com": page(html, { final_url: "https://www.example.com/" }) },
      });
      const inputs: Array<CheckerInput> = [];
      yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers: recordingCheckers(inputs),
        trainingExposure: training,
      }).pipe(Effect.provide(stub.layer));
      const byCategory = (index: number): CheckerInput | undefined => inputs[index];
      // Execution order: structured_data, semantics, agent_protocols, security, discovery.
      expect(byCategory(2)?.url).toBe("https://www.example.com/");
      expect(byCategory(0)?.url).toBe("https://example.com");
      expect(byCategory(3)?.fetchResult).toEqual({
        final_url: "https://www.example.com/",
        original_url: "https://example.com",
        redirect_chain: [],
        ssl_valid: true,
      });
    }),
  );

  it.effect("fails with fetch_failed for a DNS failure, without running checkers", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: { "https://nonexistent.invalid": new TransportError({ reason: "nxdomain" }) },
      });
      const inputs: Array<CheckerInput> = [];
      const error = yield* Effect.flip(
        runScan("https://nonexistent.invalid", {
          methodologyVersion: "v",
          checkers: recordingCheckers(inputs),
        }).pipe(Effect.provide(stub.layer)),
      );
      expect(error).toEqual(new ScanFetchFailed({ reason: "nxdomain" }));
      expect(inputs).toEqual([]);
    }),
  );

  it.effect("writes no query string and no fragment of the scanned URL to a log line", () =>
    Effect.gen(function* () {
      const target = "https://user:pw@refused.example/path?token=secret-1&email=a%40b.example#frag";
      const stub = makeStubFetcher({
        page: { [target]: new TransportError({ reason: "econnrefused" }) },
      });
      const lines: Array<string> = [];
      const capture = Logger.layer([Logger.map(Logger.formatJson, (line) => lines.push(line))]);
      yield* Effect.flip(
        runScan(target, { methodologyVersion: "v" }).pipe(
          Effect.provide(Layer.merge(stub.layer, capture)),
        ),
      );
      expect(lines.length).toBeGreaterThan(0);
      expect(Arr.filter(lines, (line) => /secret-1|a%40b|a@b|frag|pw@|user:/u.test(line))).toEqual(
        [],
      );
      expect(Arr.some(lines, Str.includes("https://refused.example/path"))).toBe(true);
    }),
  );

  it.effect("writes the scan id and the domain of a page scan to a log line, not the path", () =>
    Effect.gen(function* () {
      const target = "https://page.example/share/secret-path-5";
      const refused = makeStubFetcher({
        page: { [target]: new TransportError({ reason: "econnrefused" }) },
      });
      const blocked = makeStubFetcher({
        page: { [target]: new RequestRefused({ reason: "private_ip" }) },
      });
      const fails = (): Effect.Effect<never> => Effect.die(new Error(target));
      const lines: Array<string> = [];
      const capture = Logger.layer([Logger.map(Logger.formatJson, (line) => lines.push(line))]);
      const scanOf = (stub: ReturnType<typeof makeStubFetcher>) =>
        runScan(target, {
          methodologyVersion: "v",
          target: "page",
          scanId: "page-scan-1",
          checkers: recordingCheckers([], { security: fails }),
          trainingExposure: { check: fails },
        }).pipe(Effect.provide(Layer.merge(stub.layer, capture)), Effect.exit);
      yield* scanOf(refused);
      yield* scanOf(blocked);
      // The fatal error, the empty page, the checker that crashed and the training checker.
      expect(lines).toHaveLength(4);
      expect(Arr.filter(lines, Str.includes("secret-path-5"))).toEqual([]);
      expect(
        Arr.every(
          lines,
          (line) => Str.includes("page.example")(line) && Str.includes("page-scan-1")(line),
        ),
      ).toBe(true);
    }),
  );

  it.effect("fails with fetch_failed for a refused connection", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: { "https://refused.example": new TransportError({ reason: "econnrefused" }) },
      });
      const error = yield* Effect.flip(
        runScan("https://refused.example", { methodologyVersion: "v" }).pipe(
          Effect.provide(stub.layer),
        ),
      );
      expect(error).toEqual(new ScanFetchFailed({ reason: "econnrefused" }));
    }),
  );

  it.effect("keeps a timeout fatal when the host is unreachable", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: { "https://dead-site.example": new TransportError({ reason: "timeout" }) },
      });
      const error = yield* Effect.flip(
        runScan("https://dead-site.example", {
          methodologyVersion: "v",
          reachabilityProbe: () => Effect.succeed(false),
        }).pipe(Effect.provide(stub.layer)),
      );
      expect(error).toEqual(new ScanFetchFailed({ reason: "timeout" }));
    }),
  );

  it.effect("reclassifies a timeout as blocked access when the TCP port is open", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: { "https://tarpit.example": new TransportError({ reason: "timeout" }) },
        reachable: true,
      });
      const error = yield* Effect.flip(
        runScan("https://tarpit.example", { methodologyVersion: "v" }).pipe(
          Effect.provide(stub.layer),
        ),
      );
      expect(error).toEqual(new ScanFetchFailed({ reason: "blocked_access" }));
      expect(stub.count("fetchPage", "https://tarpit.example")).toBe(1);
    }),
  );

  it.effect("treats an invalid URL as fatal", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: { "x:": new RequestRefused({ reason: "invalid_url" }) },
      });
      expect(
        yield* Effect.flip(
          runScan("x:", { methodologyVersion: "v" }).pipe(Effect.provide(stub.layer)),
        ),
      ).toEqual(new ScanFetchFailed({ reason: "invalid_url" }));
    }),
  );

  it.effect(
    "runs checkers with an empty page, no retries and a short timeout after a recoverable failure",
    () =>
      Effect.gen(function* () {
        const stub = makeStubFetcher({
          page: { "https://waf-site.example": new TransportError({ reason: "closed" }) },
        });
        const inputs: Array<CheckerInput> = [];
        const overrides: Array<unknown> = [];
        const checkers = recordingCheckers(inputs, {
          security: () =>
            Effect.map(Effect.service(FetcherConfigOverride), (override) => {
              overrides.push(override);
              return passing("security");
            }),
        });
        const result = yield* runScan("https://waf-site.example", {
          methodologyVersion: "v",
          checkers,
          trainingExposure: training,
        }).pipe(Effect.provide(stub.layer));
        expect(result.categories).toHaveLength(5);
        expect(result.page).toEqual({
          body: "",
          headers: {},
          status: 0,
          final_url: "https://waf-site.example",
        });
        expect(result.waf_info).toEqual({
          detected: true,
          provider: "Unknown",
          type: "Connection reset",
          confidence: "medium",
        });
        expect(inputs[0]?.pageStatus).toBe(0);
        expect(overrides).toEqual([{ maxRetries: 0, receiveTimeoutMillis: 5_000 }]);
      }),
  );

  it.effect("publishes progress when a scan id is given", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const events: Array<ProgressEvent> = [];
      yield* runScan("https://example.com", {
        scanId: "scan-1",
        methodologyVersion: "v",
        checkers: recordingCheckers([]),
        trainingExposure: training,
      }).pipe(
        Effect.provide(stub.layer),
        Effect.provideService(ScanProgress, {
          publish: (event) => Effect.sync(() => events.push(event)),
        }),
      );
      expect(events[0]).toEqual({
        scan_id: "scan-1",
        checker: null,
        message: "Fetching page...",
        percent: 0,
      });
      expect(events.at(-1)).toEqual({
        scan_id: "scan-1",
        checker: null,
        message: "Scan complete",
        percent: 100,
      });
      expect(
        Arr.map(
          Arr.filter(
            events,
            (event) =>
              event.percent !== null &&
              event.checker !== null &&
              event.checker !== "training_exposure",
          ),
          (event) => [event.checker, event.message, event.percent],
        ),
      ).toEqual([
        ["structured_data", "AI Search Signals complete", 26],
        ["semantics", "Content & Semantics complete", 42],
        ["agent_protocols", "Agent Protocols complete", 58],
        ["security", "Security & Trust complete", 74],
        ["discovery", "AI Content Discovery complete", 90],
      ]);
      expect(
        Arr.some(
          events,
          (event) => event.message === "Checking AI Training Exposure..." && event.percent === 95,
        ),
      ).toBe(true);
    }),
  );

  it.effect("publishes nothing without a scan id", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const events: Array<ProgressEvent> = [];
      yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers: recordingCheckers([]),
        trainingExposure: training,
      }).pipe(
        Effect.provide(stub.layer),
        Effect.provideService(ScanProgress, {
          publish: (event) => Effect.sync(() => events.push(event)),
        }),
      );
      expect(events).toEqual([]);
    }),
  );

  it.effect("contains a crashed checker as a category error result", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const checkers = recordingCheckers([], { security: () => Effect.die("boom") });
      const result = yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers,
        trainingExposure: training,
      }).pipe(Effect.provide(stub.layer));
      const security = Arr.findFirst(
        result.categories,
        (category) => category.category === "security",
      );
      expect(security._tag === "Some" ? security.value.checkpoints[0]?.id : undefined).toBe(
        "5.error",
      );
      expect(security._tag === "Some" ? security.value.weight : undefined).toBe(0.15);
      expect(security._tag === "Some" ? security.value.max_score : undefined).toBe(100);
    }),
  );

  // `SecurityCrashFetcher` of `scanner_test.exs`: the raise happens before the checker returns.
  const throwsBeforeEffect = (): Effect.Effect<never> =>
    Effect.succeed(decodeURIComponent("%")).pipe(Effect.andThen(() => Effect.never));

  it.effect("writes only the class of a crash to the log, not its message", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const leaking: Checker["check"] = () =>
        Effect.die(new Error("cannot fetch https://example.com/?token=secret-crash-3"));
      const lines: Array<string> = [];
      const capture = Logger.layer([Logger.map(Logger.formatJson, (line) => lines.push(line))]);
      yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers: recordingCheckers([], { security: leaking }),
      }).pipe(Effect.provide(Layer.merge(stub.layer, capture)));
      expect(Arr.some(lines, Str.includes("Checker crashed"))).toBe(true);
      expect(Arr.filter(lines, Str.includes("secret-crash-3"))).toEqual([]);
    }),
  );

  it.effect("contains a checker that throws before it returns an Effect", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const checkers = recordingCheckers([], { security: throwsBeforeEffect });
      const result = yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers,
        trainingExposure: { check: throwsBeforeEffect },
      }).pipe(Effect.provide(stub.layer));
      expect(
        Arr.map(result.categories, (category) => category.checkpoints[0]?.id ?? "none"),
      ).toEqual(["x.1", "x.1", "x.1", "x.1", "5.error"]);
      expect(result.categories[4]?.checkpoints[0]?.details).toBe("Checker crashed: URIError");
      expect(result.training_exposure).toBeNull();
    }),
  );

  it.effect("contains a defect that a checker raises inside its Effect", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const raises = (): Effect.Effect<never> =>
        Effect.sync(() => decodeURIComponent("%")).pipe(Effect.andThen(() => Effect.never));
      const result = yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers: recordingCheckers([], { semantics: raises }),
        trainingExposure: { check: raises },
      }).pipe(Effect.provide(stub.layer));
      expect(result.categories[2]?.checkpoints[0]?.details).toBe("Checker crashed: URIError");
      expect(result.training_exposure).toBeNull();
    }),
  );

  it.effect("turns a checker past its 15 second budget into an error result", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const checkers = recordingCheckers([], { semantics: () => Effect.never });
      const fiber = yield* Effect.forkChild(
        runScan("https://example.com", {
          methodologyVersion: "v",
          checkers,
          trainingExposure: training,
        }).pipe(Effect.provide(stub.layer)),
      );
      yield* TestClock.adjust(15_000);
      const result = yield* Fiber.join(fiber);
      const semantics = Arr.findFirst(
        result.categories,
        (category) => category.category === "semantics",
      );
      expect(semantics._tag === "Some" ? semantics.value.checkpoints[0] : undefined).toEqual({
        id: "3.error",
        name: "Checker error",
        status: "fail",
        score: 0,
        max_score: 1,
        details: "Checker timed out after 15000ms",
        recommendation: "This checker could not complete. Try scanning again later.",
      });
    }),
  );

  it.effect(
    "gives the agent protocols checker of 2027-01 the time of its fixed stage budgets",
    () =>
      Effect.gen(function* () {
        const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
        // The three fixed stages of 2027-01 can take 16.5 s together.
        const slow = (): ReturnType<Checker["check"]> =>
          Effect.as(Effect.sleep(16_500), passing("agent_protocols"));
        const fiber = yield* Effect.forkChild(
          runScan("https://example.com", {
            methodologyVersion: "2027-01",
            checkers: recordingCheckers([], { agent_protocols: slow }),
            trainingExposure: training,
          }).pipe(Effect.provide(stub.layer)),
        );
        yield* TestClock.adjust(30_000);
        const result = yield* Fiber.join(fiber);
        const protocols = Arr.findFirst(
          result.categories,
          (category) => category.category === "agent_protocols",
        );
        expect(protocols._tag === "Some" ? protocols.value.checkpoints[0]?.id : undefined).toBe(
          "x.1",
        );
      }),
  );

  it.effect("keeps the 15 second budget of the agent protocols checker before 2027-01", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const slow = (): ReturnType<Checker["check"]> =>
        Effect.as(Effect.sleep(16_500), passing("agent_protocols"));
      const fiber = yield* Effect.forkChild(
        runScan("https://example.com", {
          methodologyVersion: "2026-10-30",
          checkers: recordingCheckers([], { agent_protocols: slow }),
          trainingExposure: training,
        }).pipe(Effect.provide(stub.layer)),
      );
      yield* TestClock.adjust(30_000);
      const result = yield* Fiber.join(fiber);
      const protocols = Arr.findFirst(
        result.categories,
        (category) => category.category === "agent_protocols",
      );
      expect(protocols._tag === "Some" ? protocols.value.checkpoints[0]?.details : undefined).toBe(
        "Checker timed out after 15000ms",
      );
    }),
  );

  it.effect("limits the site values of every checker and of the training exposure", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const long = repeat("v", 100_000);
      const loud: Checkpoint = {
        id: "x.2",
        name: "Loud",
        status: "pass",
        score: 0,
        max_score: 0,
        details: "%{value}",
        details_bindings: { value: long },
        observed: { list: Arr.replicate(long, 500) },
      };
      const loudChecker =
        (category: CategoryId): Checker["check"] =>
        () =>
          Effect.succeed(passing(category, [loud]));
      const result = yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers: recordingCheckers([], {
          structured_data: loudChecker("structured_data"),
          security: loudChecker("security"),
          agent_protocols: loudChecker("agent_protocols"),
        }),
        trainingExposure: {
          check: () =>
            Effect.succeed({
              checks: [
                {
                  id: "te.1",
                  name: "Check",
                  status: "found",
                  details: "%{value}",
                  details_bindings: { value: long },
                  extra: { list: Arr.replicate(long, 500) },
                },
              ],
              summary: "",
            }),
        },
      }).pipe(Effect.provide(stub.layer));
      const cut = `${repeat("v", siteValueLimits.url)}${truncationMarker}`;
      for (const category of ["structured_data", "security", "agent_protocols"]) {
        const item = Arr.findFirst(result.categories, (entry) => entry.category === category).pipe(
          Option.flatMap((entry) => Arr.findFirst(entry.checkpoints, (cp) => cp.id === "x.2")),
          Option.getOrUndefined,
        );
        expect(item?.details_bindings?.["value"], category).toBe(cut);
        expect(jsonSize(item), category).toBeLessThanOrEqual(checkpointJsonBytes);
      }
      const check = result.training_exposure?.checks[0];
      expect(check?.details_bindings?.["value"]).toBe(cut);
      expect(jsonSize(check)).toBeLessThanOrEqual(checkpointJsonBytes);
    }),
  );

  it.effect("runs the training exposure checker without Common Crawl, on the requested URL", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const inputs: Array<unknown> = [];
      yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers: recordingCheckers([]),
        trainingExposure: {
          check: (input) =>
            Effect.sync(() => {
              inputs.push({ url: input.url, includeCommonCrawl: input.includeCommonCrawl });
              return { checks: [], summary: "" };
            }),
        },
      }).pipe(Effect.provide(stub.layer));
      expect(inputs).toEqual([{ url: "https://example.com", includeCommonCrawl: false }]);
    }),
  );

  it.effect("keeps the scan when the training exposure checker times out", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({ page: { "https://example.com": page(html) } });
      const fiber = yield* Effect.forkChild(
        runScan("https://example.com", {
          methodologyVersion: "v",
          checkers: recordingCheckers([]),
          trainingExposure: { check: () => Effect.never },
        }).pipe(Effect.provide(stub.layer)),
      );
      yield* TestClock.adjust(15_000);
      expect((yield* Fiber.join(fiber)).training_exposure).toBeNull();
    }),
  );

  it.effect("reuses identical metadata fetches within one scan", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: { "https://example.com": page(html) },
        text: { "https://example.com/auth.md": textResult("# Auth") },
      });
      const fetchAuth: Checker["check"] = () =>
        Effect.flatMap(Effect.service(Fetcher), (fetcher) =>
          Effect.as(
            Effect.result(fetcher.fetchText("https://example.com/auth.md")),
            passing("security"),
          ),
        );
      const checkers = recordingCheckers([], {
        security: fetchAuth,
        discovery: (input) => Effect.as(fetchAuth(input), passing("discovery")),
      });
      yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers,
        trainingExposure: training,
      }).pipe(Effect.provide(stub.layer));
      expect(stub.count("fetchText", "https://example.com/auth.md")).toBe(1);
    }),
  );

  it("bounds the duration of one scan", () => {
    expect(maxDurationMillis(makeStubFetcher().fetcher)).toBe(20_000 + 6 * 15_000 + 3_000);
  });
});

describe("verified_api_endpoint/2", () => {
  const verified = (
    status: number,
    url: string,
    checkpointStatus: Checkpoint["status"] = "pass",
  ): CategoryResult =>
    passing("agent_protocols", [
      {
        id: "4.19",
        name: "API",
        status: checkpointStatus,
        score: 1,
        max_score: 1,
        details: "x",
        details_bindings: { response_status: status, url },
      },
    ]);

  it("returns the same-origin URL of a passed 4.19 with a 2xx response", () => {
    expect(
      verifiedApiEndpoint([verified(200, "https://example.com/api")], "https://example.com/"),
    ).toBe("https://example.com/api");
    expect(
      verifiedApiEndpoint([verified(200, "https://api.example.com/")], "https://example.com/"),
    ).toBeNull();
    expect(
      verifiedApiEndpoint([verified(404, "https://example.com/api")], "https://example.com/"),
    ).toBeNull();
    expect(
      verifiedApiEndpoint(
        [verified(200, "https://example.com/api", "fail")],
        "https://example.com/",
      ),
    ).toBeNull();
    expect(verifiedApiEndpoint([], "https://example.com/")).toBeNull();
  });
});
