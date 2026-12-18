/**
 * Browser runtime coverage configuration, CSP and Document-Policy headers, consent gating,
 * lifecycle controller and Vite build gating (issue #244).
 */
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";
import { isBrowserCoverageBuild } from "../scripts/browser-coverage-plugin.ts";
import {
  installAnalytics,
  type AnalyticsDocument,
  type AnalyticsWindow,
} from "../src/client/analytics.ts";
import {
  browserBeaconConfig,
  createBrowserCoverageController,
} from "../src/client/browser-coverage.ts";
import { browserCoverageBindings } from "../src/shell/browser-coverage-bindings.ts";
import { shellConfig } from "../src/shell/config.ts";
import { browserHeaders } from "../src/shell/security.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const PUB_KEY = "fallow_pub_k1_browser-coverage-test-key";
const SRV_KEY = "fallow_srv_k1_server-only-test-key";
const LIVE_KEY = "fallow_live_k1_full-access-test-key";

const bound = (stage: Readonly<Record<string, string>>) =>
  Effect.runSync(Config.all(browserCoverageBindings).parse(ConfigProvider.fromUnknown(stage)));

const consentFixture = (options?: {
  readonly doNotTrack?: string;
  readonly globalPrivacyControl?: boolean;
}) => {
  const localValues = new Map<string, string>();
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
    triggerStorage: (key: string) => listeners.get("storage")?.({ key }),
  };
};

describe("browser coverage bindings and shell config", () => {
  it("stays off when unset or when the key is not a publishable fallow_pub_k1_ key", () => {
    const empty = bound({});
    expect(shellConfig(empty, "isagentready").browserCoverage).toBeNull();
    expect(
      shellConfig(
        bound({ FALLOW_BROWSER_INGEST_KEY: SRV_KEY, FALLOW_COMMIT_SHA: SHA }),
        "isagentready",
      ).browserCoverage,
    ).toBeNull();
    expect(
      shellConfig(
        bound({ FALLOW_BROWSER_INGEST_KEY: LIVE_KEY, FALLOW_COMMIT_SHA: SHA }),
        "isagentready",
      ).browserCoverage,
    ).toBeNull();
    expect(
      shellConfig(
        bound({ FALLOW_BROWSER_INGEST_KEY: PUB_KEY, FALLOW_COMMIT_SHA: "not-a-sha" }),
        "isagentready",
      ).browserCoverage,
    ).toBeNull();
    expect(
      shellConfig(
        bound({
          FALLOW_BROWSER_INGEST_KEY: PUB_KEY,
          FALLOW_COMMIT_SHA: SHA,
          FALLOW_API_URL: "https://evil.example.com",
        }),
        "isagentready",
      ).browserCoverage,
    ).toBeNull();
  });

  it("enables browser coverage on isagentready with a publishable key and 40-hex commit SHA", () => {
    const env = bound({
      FALLOW_BROWSER_INGEST_KEY: PUB_KEY,
      FALLOW_COMMIT_SHA: SHA,
    });
    expect(shellConfig(env, "isagentready").browserCoverage).toEqual({
      apiKey: PUB_KEY,
      commitSha: SHA,
      endpoint: "https://api.fallow.cloud",
      projectId: "isagentready/isagentready",
    });
    expect(shellConfig(env, "webmcpaudit").browserCoverage).toBeNull();
  });

  it("adds Fallow Cloud to connect-src and sends Document-Policy: js-profiling when active", () => {
    const headers = Object.fromEntries(
      browserHeaders(
        "nonce-1",
        { token: "phc_test", host: "https://eu.i.posthog.com" },
        {
          apiKey: PUB_KEY,
          commitSha: SHA,
          endpoint: "https://api.fallow.cloud",
          projectId: "isagentready/isagentready",
        },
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
});

describe("browser coverage client lifecycle and consent gating", () => {
  it("builds a beacon config with browser surface, blocks, script chunks and error breakdown", () => {
    const cfg = browserBeaconConfig({
      apiKey: PUB_KEY,
      commitSha: SHA,
      endpoint: "https://api.fallow.cloud",
      projectId: "isagentready/isagentready",
    });
    expect(cfg.runtimeSurface).toBe("browser");
    expect(cfg.coverageOrigin).toBe("production");
    expect(cfg.sampleRate).toBe(1);
    expect(cfg.commitSha).toBe(SHA);
    expect(Reflect.get(cfg, "blockSource")).toBeDefined();
    expect(Reflect.get(cfg, "scriptChunkSource")).toBeDefined();
    expect(Reflect.get(cfg, "errorSource")).toBeDefined();
    expect(Reflect.get(cfg, "errorBreakdown")).toBeDefined();
  });

  it("starts once when enabled and stops cleanly on disable", () => {
    let starts = 0;
    let stops = 0;
    const controller = createBrowserCoverageController(
      {
        apiKey: PUB_KEY,
        commitSha: SHA,
        endpoint: "https://api.fallow.cloud",
        projectId: "isagentready/isagentready",
      },
      () => {
        starts += 1;
        return {
          stop: () => {
            stops += 1;
          },
        };
      },
    );
    controller.setEnabled(false);
    expect([starts, stops]).toEqual([0, 0]);
    controller.setEnabled(true);
    controller.setEnabled(true);
    expect([starts, stops]).toEqual([1, 0]);
    controller.setEnabled(false);
    controller.setEnabled(false);
    expect([starts, stops]).toEqual([1, 1]);
    controller.setEnabled(true);
    expect([starts, stops]).toEqual([2, 1]);
  });

  it("notifies onConsentChange for allow, decline, storage withdrawal and DNT/GPC", () => {
    const events: Array<boolean> = [];
    const fx = consentFixture();
    installAnalytics(null, fx.win, fx.doc, (permitted) => {
      events.push(permitted);
    });
    expect(events).toEqual([false]);
    expect(fx.banner.hidden).toBe(false);

    fx.allow();
    expect(events).toEqual([false, true]);
    expect(fx.captures).toEqual([]);

    fx.localValues.delete("iar:analytics-consent");
    fx.triggerStorage("iar:analytics-consent");
    expect(events).toEqual([false, true, false]);

    fx.decline();
    expect(events).toEqual([false, true, false, false]);

    const gpcEvents: Array<boolean> = [];
    const gpc = consentFixture({ globalPrivacyControl: true });
    installAnalytics(null, gpc.win, gpc.doc, (permitted) => {
      gpcEvents.push(permitted);
    });
    gpc.allow();
    expect(gpcEvents).toEqual([false, false]);
  });

  it("enables Vite instrumentation only for a publishable key and 40-hex SHA", () => {
    expect(isBrowserCoverageBuild({})).toBe(false);
    expect(
      isBrowserCoverageBuild({ FALLOW_BROWSER_INGEST_KEY: SRV_KEY, FALLOW_COMMIT_SHA: SHA }),
    ).toBe(false);
    expect(
      isBrowserCoverageBuild({ FALLOW_BROWSER_INGEST_KEY: PUB_KEY, FALLOW_COMMIT_SHA: "short" }),
    ).toBe(false);
    expect(
      isBrowserCoverageBuild({ FALLOW_BROWSER_INGEST_KEY: PUB_KEY, FALLOW_COMMIT_SHA: SHA }),
    ).toBe(true);
  });
});
