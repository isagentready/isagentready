/**
 * Browser runtime coverage configuration, CSP and Document-Policy headers, consent gating,
 * lifecycle controller, payload sanitization, baseline resets and Vite build gating (issue #244).
 */
import { createBrowserBeacon } from "@fallow-cli/beacon/browser";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import {
  browserCoveragePlugin,
  isBrowserCoverageBuild,
} from "../scripts/browser-coverage-plugin.ts";
import {
  installAnalytics,
  type AnalyticsDocument,
  type AnalyticsWindow,
} from "../src/client/analytics.ts";
import {
  BROWSER_COVERAGE_SAMPLE_RATE,
  browserBeaconConfig,
  createBrowserCoverageController,
  resetIstanbulCoverageCounters,
  resetIstanbulWallTimeCounters,
  sanitizeBrowserErrorGroup,
} from "../src/client/browser-coverage.ts";
import { isPrivateTokenPath } from "../src/shell/analytics.tsx";
import { browserCoverageBindings } from "../src/shell/browser-coverage-bindings.ts";
import { shellConfig } from "../src/shell/config.ts";
import { browserHeaders } from "../src/shell/security.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const PUB_KEY = "fallow_pub_k1_browser-coverage-test-key";
const SRV_KEY = "fallow_srv_k1_server-only-test-key";
const LIVE_KEY = "fallow_live_k1_full-access-test-key";

const COVERAGE_CONFIG = {
  apiKey: PUB_KEY,
  commitSha: SHA,
  endpoint: "https://api.fallow.cloud",
  projectId: "isagentready/isagentready",
};

const bound = (stage: Readonly<Record<string, string>>) =>
  Effect.runSync(Config.all(browserCoverageBindings).parse(ConfigProvider.fromUnknown(stage)));

const consentFixture = (options?: {
  readonly doNotTrack?: string;
  readonly globalPrivacyControl?: boolean;
  readonly now?: () => number;
  readonly initialLocal?: Readonly<Record<string, string>>;
}) => {
  const localValues = new Map<string, string>(Object.entries(options?.initialLocal ?? {}));
  const sessionValues = new Map<string, string>();
  const listeners = new Map<string, (event: { readonly key?: string | null }) => void>();
  const clickHandlers = new Map<string, () => void>();
  const captures: Array<string> = [];
  const win: AnalyticsWindow = {
    location: { origin: "https://isagentready.com", pathname: "/en/" },
    navigator: {
      doNotTrack: options?.doNotTrack ?? "0",
      globalPrivacyControl: options?.globalPrivacyControl ?? false,
    },
    localStorage: {
      getItem: (key) => localValues.get(key) ?? null,
      setItem: (key, value) => {
        localValues.set(key, value);
      },
      removeItem: (key) => {
        localValues.delete(key);
      },
    },
    sessionStorage: {
      getItem: (key) => sessionValues.get(key) ?? null,
      setItem: (key, value) => {
        sessionValues.set(key, value);
      },
      removeItem: (key) => {
        sessionValues.delete(key);
      },
    },
    crypto: { randomUUID: () => "b636d21f-cd6d-4e83-9bf9-36ac441fb00a" },
    Date: options?.now === undefined ? Date : { now: options.now },
    matchMedia: () => ({ matches: false }),
    addEventListener: (name, listener) => {
      listeners.set(name, listener);
    },
    fetch: async (url) => {
      captures.push(url);
    },
  };
  const banner = { hidden: true };
  const doc: AnalyticsDocument = {
    referrer: "",
    querySelector: (selector) => {
      if (selector === "[data-analytics-consent]") {
        return banner;
      }
      if (selector === "[data-analytics-allow]" || selector === "[data-analytics-decline]") {
        return {
          hidden: false,
          addEventListener: (_name, listener) => {
            clickHandlers.set(selector, listener);
          },
        };
      }
      return null;
    },
  };
  return {
    win,
    doc,
    banner,
    captures,
    localValues,
    allow: () => clickHandlers.get("[data-analytics-allow]")?.(),
    decline: () => clickHandlers.get("[data-analytics-decline]")?.(),
    triggerStorage: (key: string | null) => listeners.get("storage")?.({ key }),
  };
};

describe("browser coverage bindings and shell config", () => {
  it("stays off when unset, not opted in, or when the key is not a publishable fallow_pub_k1_ key", () => {
    const empty = bound({});
    expect(shellConfig(empty, "isagentready").browserCoverage).toBeNull();
    for (const flag of [undefined, "", "false", "0", "yes"]) {
      const stage: Record<string, string> = {
        FALLOW_BROWSER_INGEST_KEY: PUB_KEY,
        FALLOW_COMMIT_SHA: SHA,
        ...(flag === undefined ? {} : { FALLOW_BROWSER_COVERAGE: flag }),
      };
      expect(shellConfig(bound(stage), "isagentready").browserCoverage).toBeNull();
    }
    expect(
      shellConfig(
        bound({
          FALLOW_BROWSER_COVERAGE: "true",
          FALLOW_BROWSER_INGEST_KEY: SRV_KEY,
          FALLOW_COMMIT_SHA: SHA,
        }),
        "isagentready",
      ).browserCoverage,
    ).toBeNull();
    expect(
      shellConfig(
        bound({
          FALLOW_BROWSER_COVERAGE: "true",
          FALLOW_BROWSER_INGEST_KEY: LIVE_KEY,
          FALLOW_COMMIT_SHA: SHA,
        }),
        "isagentready",
      ).browserCoverage,
    ).toBeNull();
    expect(
      shellConfig(
        bound({
          FALLOW_BROWSER_COVERAGE: "true",
          FALLOW_BROWSER_INGEST_KEY: PUB_KEY,
          FALLOW_COMMIT_SHA: "not-a-sha",
        }),
        "isagentready",
      ).browserCoverage,
    ).toBeNull();
    expect(
      shellConfig(
        bound({
          FALLOW_BROWSER_COVERAGE: "true",
          FALLOW_BROWSER_INGEST_KEY: PUB_KEY,
          FALLOW_COMMIT_SHA: SHA,
          FALLOW_API_URL: "https://evil.example.com",
        }),
        "isagentready",
      ).browserCoverage,
    ).toBeNull();
  });

  it("enables browser coverage on isagentready only when opted in with a publishable key and 40-hex commit SHA", () => {
    for (const flag of ["true", "1"]) {
      const env = bound({
        FALLOW_BROWSER_COVERAGE: flag,
        FALLOW_BROWSER_INGEST_KEY: PUB_KEY,
        FALLOW_COMMIT_SHA: SHA,
      });
      expect(shellConfig(env, "isagentready").browserCoverage).toEqual(COVERAGE_CONFIG);
      expect(shellConfig(env, "webmcpaudit").browserCoverage).toBeNull();
    }
  });

  it("adds Fallow Cloud to connect-src and sends Document-Policy: js-profiling when active", () => {
    const headers = Object.fromEntries(
      browserHeaders(
        "nonce-1",
        { token: "phc_test", host: "https://eu.i.posthog.com" },
        COVERAGE_CONFIG,
      ),
    );
    expect(headers["content-security-policy"]).toContain(
      "connect-src 'self' https://eu.i.posthog.com https://api.fallow.cloud",
    );
    expect(headers["document-policy"]).toBe("js-profiling");

    const withoutCoverage = Object.fromEntries(browserHeaders("nonce-1", null, null));
    expect(withoutCoverage["content-security-policy"]).toContain("connect-src 'self';");
    expect(withoutCoverage["document-policy"]).toBeUndefined();
  });

  it("identifies lead and monitoring token routes for client-side navigation guards", () => {
    expect(isPrivateTokenPath("/en/monitoring/recovery")).toBe(true);
    expect(isPrivateTokenPath("/nl/monitoring/email/verify/token-123")).toBe(true);
    expect(isPrivateTokenPath("/en/unsubscribe/token-123")).toBe(true);
    expect(isPrivateTokenPath("/en/verify/token-123")).toBe(true);
    expect(isPrivateTokenPath("/en/scan/example.com")).toBe(false);
    expect(isPrivateTokenPath("/en/")).toBe(false);
  });
});

describe("browser coverage client lifecycle, sampling and sanitization", () => {
  it("builds a beacon config with memory-only budget storage, blocks, wall time, script chunks and error breakdown", () => {
    const cfg = browserBeaconConfig(COVERAGE_CONFIG);
    expect(cfg.runtimeSurface).toBe("browser");
    expect(cfg.coverageOrigin).toBe("production");
    expect(cfg.commitSha).toBe(SHA);
    expect(cfg.captureWallTime).toBe(true);
    expect(Reflect.get(cfg, "wallTimeSource")).toBeDefined();
    expect(Reflect.get(cfg, "blockSource")).toBeDefined();
    expect(Reflect.get(cfg, "scriptChunkSource")).toBeDefined();
    expect(Reflect.get(cfg, "errorSource")).toBeDefined();
    expect(Reflect.get(cfg, "errorBreakdown")).toBeDefined();
    expect(cfg.budgetStateStorage).toBeDefined();
    void cfg.budgetStateStorage?.write("k", "v");
    expect(cfg.budgetStateStorage?.read("k")).toBe("v");
    void cfg.budgetStateStorage?.remove("k");
    expect(cfg.budgetStateStorage?.read("k")).toBeNull();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis, "__coverage__");
    Reflect.deleteProperty(globalThis, "__fallow_wall_time__");
  });

  it("flushes browserWallTime deltas from globalThis.__fallow_wall_time__ only while allowed", async () => {
    const bodies: Array<string> = [];
    vi.stubGlobal("fetch", async (_input: string, init?: RequestInit) => {
      bodies.push(typeof init?.body === "string" ? init.body : "");
      return new Response(null, { status: 202 });
    });
    const coverageMap = {
      "apps/web/src/example.ts": {
        path: "apps/web/src/example.ts",
        fnMap: {
          "0": {
            name: "renderCard",
            decl: { start: { line: 1, column: 0 }, end: { line: 1, column: 10 } },
            loc: { start: { line: 1, column: 0 }, end: { line: 3, column: 1 } },
            line: 1,
          },
          "1": {
            name: "unusedCard",
            decl: { start: { line: 5, column: 0 }, end: { line: 5, column: 10 } },
            loc: { start: { line: 5, column: 0 }, end: { line: 7, column: 1 } },
            line: 5,
          },
        },
        f: { "0": 2, "1": 0 },
        statementMap: {},
        s: {},
        branchMap: {},
        b: {},
      },
    };
    vi.stubGlobal("window", {
      __coverage__: coverageMap,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    Reflect.set(globalThis, "__coverage__", coverageMap);
    Reflect.set(globalThis, "__fallow_wall_time__", {
      "apps/web/src/example.ts": {
        path: "apps/web/src/example.ts",
        hash: "h-browser-wall-1",
        sampleRate: 1,
        sampleEvery: 1,
        f: {
          "0": {
            samples: 2,
            totalMs: 14.5,
            selfMs: 11,
            maxTotalMs: 9.5,
          },
        },
      },
    });
    let allowed = true;
    const beacon = createBrowserBeacon(
      browserBeaconConfig(COVERAGE_CONFIG, {
        isAllowed: () => allowed,
        origin: "https://isagentready.com",
      }),
    );
    beacon.start();
    await beacon.flush();
    allowed = false;
    Reflect.set(globalThis, "__fallow_wall_time__", {
      "apps/web/src/example.ts": {
        path: "apps/web/src/example.ts",
        hash: "h-browser-wall-1",
        sampleRate: 1,
        sampleEvery: 1,
        f: {
          "0": {
            samples: 5,
            totalMs: 40,
            selfMs: 30,
            maxTotalMs: 12,
          },
        },
      },
    });
    await beacon.flush();
    beacon.stop();

    expect(bodies.length).toBe(1);
    const body = bodies[0] ?? "";
    expect(body).toContain('"browserWallTime"');
    expect(body).toContain('"filePath":"apps/web/src/example.ts"');
    expect(body).toContain('"functionName":"renderCard"');
    expect(body).toContain('"samples":2');
    expect(body).not.toContain(PUB_KEY);
    expect(body).not.toMatch(/https?:\/\//);
  });

  it("strips free-text error messages, routes and non-asset stack frames", () => {
    const sanitized = sanitizeBrowserErrorGroup(
      {
        fingerprint: "fp-1",
        type: "TypeError",
        message: "Failed scanning private.example.com",
        count: 1,
        firstSeenAt: "2026-12-18T08:00:00.000Z",
        lastSeenAt: "2026-12-18T08:00:00.000Z",
        handled: false,
        source: "uncaught",
        route: "/en/scan/private.example.com",
        stack: [
          { url: "https://isagentready.com/en/scan/private.example.com", line: 10, column: 2 },
          { url: "https://isagentready.com/assets/main-abc123.js?v=1", line: 42, column: 8 },
          { url: "https://thirdparty.example/widget.js", line: 1, column: 1 },
        ],
      },
      "https://isagentready.com",
    );
    expect(sanitized).not.toBeNull();
    expect(sanitized?.message).toBe("TypeError");
    expect(sanitized?.route).toBeUndefined();
    expect(sanitized?.stack).toEqual([{ url: "/assets/main-abc123.js", line: 42, column: 8 }]);

    const documentOnly = sanitizeBrowserErrorGroup(
      {
        fingerprint: "fp-2",
        type: "Error",
        message: "Boom",
        count: 1,
        firstSeenAt: "2026-12-18T08:00:00.000Z",
        lastSeenAt: "2026-12-18T08:00:00.000Z",
        handled: false,
        source: "uncaught",
        stack: [
          { url: "https://isagentready.com/en/scan/private.example.com", line: 1, column: 1 },
        ],
      },
      "https://isagentready.com",
    );
    expect(documentOnly).toBeNull();
  });

  it("samples once per session before installing any hooks", () => {
    expect(BROWSER_COVERAGE_SAMPLE_RATE).toBe(0.1);
    let starts = 0;
    const unsampled = createBrowserCoverageController(COVERAGE_CONFIG, {
      sampleRate: 0.1,
      random: () => 0.5,
      startCollectors: () => {
        starts += 1;
        return { stop: () => undefined };
      },
    });
    unsampled.setEnabled(true);
    unsampled.setEnabled(false);
    unsampled.setEnabled(true);
    expect(starts).toBe(0);

    let sampledStarts = 0;
    let stops = 0;
    const resetFlags: Array<boolean> = [];
    const sampled = createBrowserCoverageController(COVERAGE_CONFIG, {
      sampleRate: 0.1,
      random: () => 0.05,
      startCollectors: (_cfg, session) => {
        sampledStarts += 1;
        resetFlags.push(session.resetBaseline);
        return {
          stop: () => {
            stops += 1;
          },
        };
      },
    });
    sampled.setEnabled(true);
    sampled.setEnabled(true);
    expect([sampledStarts, stops]).toEqual([1, 0]);
    sampled.setEnabled(false);
    sampled.setEnabled(false);
    expect([sampledStarts, stops]).toEqual([1, 1]);
    sampled.setEnabled(true);
    expect([sampledStarts, stops]).toEqual([2, 1]);
    expect(resetFlags).toEqual([false, true]);
  });

  it("closes the per-instance send gate before stopping the self-profiler so disable never flushes", async () => {
    const requests: Array<string> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input) => {
      requests.push(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      return new Response(null, { status: 202 });
    };
    const MockProfiler = class {
      readonly sampleInterval = 10;
      stop = async () => ({
        resources: ["https://isagentready.com/assets/app-abc123.js"],
        frames: [{ name: "render", resourceId: 0, line: 1, column: 1 }],
        stacks: [{ frameId: 0 }],
        samples: [{ timestamp: 10, stackId: 0 }],
      });
    };
    const controller = createBrowserCoverageController(COVERAGE_CONFIG, {
      sampleRate: 1,
      origin: "https://isagentready.com",
      profilerHost: {
        Profiler: MockProfiler,
        origin: "https://isagentready.com",
        now: () => 100,
        random: () => 0,
      },
    });
    controller.setEnabled(true);
    controller.setEnabled(false);
    // Re-enabling immediately must not let the previous stopped profiler flush.
    controller.setEnabled(true);
    controller.setEnabled(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    globalThis.fetch = originalFetch;
    expect(requests).toEqual([]);
  });

  it("resets accumulated Istanbul coverage counters before enabling after a disabled period", () => {
    const coverage = {
      "apps/web/src/example.ts": {
        path: "apps/web/src/example.ts",
        f: { "0": 5, "1": 2 },
        s: { "0": 9 },
        b: { "0": [3, 1] },
      },
    };
    resetIstanbulCoverageCounters(coverage);
    expect(coverage["apps/web/src/example.ts"].f).toEqual({ "0": 0, "1": 0 });
    expect(coverage["apps/web/src/example.ts"].s).toEqual({ "0": 0 });
    expect(coverage["apps/web/src/example.ts"].b).toEqual({ "0": [0, 0] });
  });

  it("resets accumulated Istanbul wall-time counters before enabling after a disabled period", () => {
    const wallTime = {
      "apps/web/src/example.ts": {
        path: "apps/web/src/example.ts",
        hash: "h-reset-1",
        sampleRate: 1,
        sampleEvery: 1,
        f: {
          "0": {
            samples: 4,
            totalMs: 25,
            selfMs: 12,
            maxTotalMs: 10,
            histogram: [1, 2, 1],
          },
        },
      },
    };
    resetIstanbulWallTimeCounters(wallTime);
    expect(wallTime["apps/web/src/example.ts"].f["0"]).toEqual({
      samples: 0,
      totalMs: 0,
      selfMs: 0,
      maxTotalMs: 0,
      histogram: [0, 0, 0],
    });
  });

  it("handles consent versioning, storage clear (key null), expiry and DNT/GPC", () => {
    let clock = 1_000_000;
    const events: Array<boolean> = [];
    let checkLive: () => boolean = () => false;
    const legacy = consentFixture({
      now: () => clock,
      initialLocal: {
        "iar:analytics-consent": JSON.stringify({
          choice: "allow",
          expires: clock + 10_000,
        }),
      },
    });
    installAnalytics(null, legacy.win, legacy.doc, (permitted, isCurrentlyPermitted) => {
      events.push(permitted);
      checkLive = isCurrentlyPermitted;
    });
    // Legacy v1 PostHog-only consent does not enable Fallow Cloud and re-opens the banner.
    expect(events).toEqual([false]);
    expect(checkLive()).toBe(false);
    expect(legacy.banner.hidden).toBe(false);

    legacy.allow();
    expect(events).toEqual([false, true]);
    expect(checkLive()).toBe(true);
    expect(legacy.captures).toEqual([]);

    // Expiry revokes live permission even without a new click or storage event.
    clock += 181 * 24 * 60 * 60 * 1000;
    expect(checkLive()).toBe(false);

    // Reset clock and test localStorage.clear() storage event (key === null).
    clock = 1_000_000;
    legacy.allow();
    expect(checkLive()).toBe(true);
    legacy.localValues.clear();
    legacy.triggerStorage(null);
    expect(events.at(-1)).toBe(false);
    expect(checkLive()).toBe(false);

    const gpcEvents: Array<boolean> = [];
    const gpc = consentFixture({ globalPrivacyControl: true });
    installAnalytics(null, gpc.win, gpc.doc, (permitted) => {
      gpcEvents.push(permitted);
    });
    gpc.allow();
    expect(gpcEvents).toEqual([false, false]);
  });

  it("enables Vite instrumentation only when opted in with a publishable key and 40-hex SHA", () => {
    expect(isBrowserCoverageBuild({})).toBe(false);
    for (const flag of [undefined, "", "false", "0", "yes"]) {
      expect(
        isBrowserCoverageBuild({
          FALLOW_BROWSER_INGEST_KEY: PUB_KEY,
          FALLOW_COMMIT_SHA: SHA,
          ...(flag === undefined ? {} : { FALLOW_BROWSER_COVERAGE: flag }),
        }),
      ).toBe(false);
    }
    expect(
      isBrowserCoverageBuild({
        FALLOW_BROWSER_COVERAGE: "true",
        FALLOW_BROWSER_INGEST_KEY: SRV_KEY,
        FALLOW_COMMIT_SHA: SHA,
      }),
    ).toBe(false);
    expect(
      isBrowserCoverageBuild({
        FALLOW_BROWSER_COVERAGE: "true",
        FALLOW_BROWSER_INGEST_KEY: PUB_KEY,
        FALLOW_COMMIT_SHA: "short",
      }),
    ).toBe(false);
    expect(
      isBrowserCoverageBuild({
        FALLOW_BROWSER_COVERAGE: "true",
        FALLOW_BROWSER_INGEST_KEY: PUB_KEY,
        FALLOW_COMMIT_SHA: SHA,
      }),
    ).toBe(true);
    expect(
      isBrowserCoverageBuild({
        FALLOW_BROWSER_COVERAGE: "1",
        FALLOW_BROWSER_INGEST_KEY: PUB_KEY,
        FALLOW_COMMIT_SHA: SHA,
      }),
    ).toBe(true);
  });

  it("resets compact-mode array counters while preserving file hashes", () => {
    const coverage: Record<string, { hash: string; f: Array<number> }> = {
      "apps/web/src/example.ts": {
        hash: "0123456789abcdef",
        f: [3, 0, 5],
      },
    };
    resetIstanbulCoverageCounters(coverage);
    expect(coverage["apps/web/src/example.ts"]).toEqual({
      hash: "0123456789abcdef",
      f: [0, 0, 0],
    });
  });

  it("flushes compact externalFunctions deltas only while allowed", async () => {
    const bodies: Array<string> = [];
    vi.stubGlobal("fetch", async (_input: string, init?: RequestInit) => {
      bodies.push(typeof init?.body === "string" ? init.body : "");
      return new Response(null, { status: 202 });
    });
    const compactCoverage = {
      "apps/web/src/example.ts": {
        hash: "0123456789abcdef",
        f: [2, 0],
      },
    };
    vi.stubGlobal("window", {
      __coverage__: compactCoverage,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
    Reflect.set(globalThis, "__coverage__", compactCoverage);

    let allowed = true;
    const beacon = createBrowserBeacon(
      browserBeaconConfig(COVERAGE_CONFIG, {
        isAllowed: () => allowed,
        origin: "https://isagentready.com",
      }),
    );
    beacon.start();
    await beacon.flush();

    allowed = false;
    compactCoverage["apps/web/src/example.ts"].f[1] = 1;
    await beacon.flush();
    beacon.stop();

    expect(bodies.length).toBe(1);
    const body = bodies[0] ?? "";
    expect(body).toContain('"externalFunctions"');
    expect(body).toContain('"key":"apps/web/src/example.ts"');
    expect(body).toContain('"hash":"0123456789abcdef"');
    expect(body).not.toContain(PUB_KEY);
    expect(body).not.toMatch(/https?:\/\//);
  });

  it("instruments client modules in compact mode and writes the coverage manifest", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "isagentready-compact-cov-"));
    onTestFinished(() => {
      rmSync(tempDir, { recursive: true, force: true });
    });
    const manifestPath = join(tempDir, "coverage-manifest.json");
    const plugin = browserCoveragePlugin(tempDir, manifestPath);
    const moduleId = join(tempDir, "apps/web/src/example.ts");
    const context = { environment: { name: "client" } };

    const invoke = (hook: unknown, args: ReadonlyArray<unknown>): unknown =>
      typeof hook === "function" ? Reflect.apply(hook, context, args) : undefined;
    const transform = plugin.transform;
    const handler =
      typeof transform === "object" && transform !== null
        ? Reflect.get(transform, "handler")
        : null;

    invoke(plugin.buildStart, []);
    const transformed: unknown = await invoke(handler, [
      "export const renderCard = () => 1;\nexport const unusedCard = () => 2;\n",
      moduleId,
    ]);
    expect(transformed).not.toBeNull();
    const code =
      typeof transformed === "object" && transformed !== null
        ? String(Reflect.get(transformed, "code"))
        : "";
    expect(code).toContain("__coverage__");
    expect(code).not.toContain("statementMap");
    expect(code).not.toContain("branchMap");

    await invoke(plugin.generateBundle, [
      {},
      { "assets/example.js": { type: "chunk", moduleIds: [moduleId] } },
    ]);
    invoke(plugin.closeBundle, []);

    const manifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
    expect(manifest).toMatchObject({
      schemaVersion: 1,
      kind: "fallow-coverage-manifest",
      counters: "functions",
      surface: "browser",
      files: {
        "apps/web/src/example.ts": {
          path: "apps/web/src/example.ts",
          functions: [expect.any(Array), expect.any(Array)],
        },
      },
    });
  });
});
