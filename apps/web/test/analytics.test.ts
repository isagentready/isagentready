/**
 * The tests of `assets/js/analytics.test.mjs`, ported to Vitest. Each test keeps its name and its
 * assertions.
 */
import { setImmediate as settleImports } from "node:timers/promises";
import { describe, expect, it } from "vite-plus/test";
import {
  createAnalyticsBridge,
  installAnalytics,
  type AnalyticsController,
  type AnalyticsDocument,
  type AnalyticsWindow,
} from "../src/client/analytics.ts";

type FakeStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  readonly values: Map<string, string>;
};

const storage = (): FakeStorage => {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    values,
  };
};

type Capture = {
  readonly url: string;
  readonly options: RequestInit;
  readonly body: {
    readonly event: string;
    readonly properties: Readonly<Record<string, unknown>>;
  };
};

type FixtureOptions = {
  readonly navigator?: { readonly doNotTrack?: string; readonly globalPrivacyControl?: boolean };
  readonly Date?: { readonly now: () => number };
  readonly referrer?: string;
  readonly storageUnavailable?: boolean;
};

type Deferred = {
  readonly promise: Promise<AnalyticsController | null>;
  readonly resolve: (value: AnalyticsController | null) => void;
};

const deferred = (): Deferred => {
  let resolve: (value: AnalyticsController | null) => void = () => undefined;
  const promise = new Promise<AnalyticsController | null>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

const fixture = (options: FixtureOptions = {}) => {
  const listeners = new Map<string, (event: { readonly key?: string | null }) => void>();
  const buttons = Object.fromEntries(
    ["allow", "decline", "settings"].map((name) => [
      name,
      {
        hidden: false,
        addEventListener: (_event: "click", listener: () => void) => {
          listeners.set(name, listener);
        },
        setAttribute: () => undefined,
      },
    ]),
  );
  const banner = { hidden: true };
  const captures: Array<Capture> = [];
  const local = storage();
  const session = storage();
  const location = {
    origin: "https://isagentready.com",
    pathname: "/en/",
    search: "?email=secret@example.com",
    hash: "#private",
  };
  const win: AnalyticsWindow & {
    readonly localStorage: FakeStorage;
    readonly sessionStorage: FakeStorage;
    readonly location: typeof location;
  } = {
    location,
    navigator: { doNotTrack: "0", globalPrivacyControl: false, ...options.navigator },
    localStorage: local,
    sessionStorage: session,
    crypto: { randomUUID: () => "b636d21f-cd6d-4e83-9bf9-36ac441fb00a" },
    Date: options.Date ?? Date,
    matchMedia: () => ({ matches: false }),
    addEventListener: (name, listener) => {
      listeners.set(name, listener);
    },
    fetch: async (url, init) => {
      captures.push({
        url,
        options: init,
        body: JSON.parse(typeof init.body === "string" ? init.body : "null"),
      });
    },
  };
  const doc: AnalyticsDocument = {
    referrer: options.referrer ?? "https://www.google.com/search?q=secret@example.com",
    querySelector: (selector) => {
      if (selector === "[data-analytics-consent]") {
        return banner;
      }
      for (const [name, button] of Object.entries(buttons)) {
        if (selector === `[data-analytics-${name}]`) {
          return button;
        }
      }
      return null;
    },
  };
  if (options.storageUnavailable === true) {
    for (const name of ["localStorage", "sessionStorage"]) {
      Object.defineProperty(win, name, {
        get: () => {
          // The fake browser blocks storage access, as a private window can.
          return Reflect.apply(() => JSON.parse("{"), undefined, []);
        },
      });
    }
  }
  const controller = installAnalytics(
    { token: "phc_test", host: "https://eu.i.posthog.com" },
    win,
    doc,
  );
  return { win, captures, listeners, banner, controller };
};

const click = (
  listeners: Map<string, (event: { readonly key?: string | null }) => void>,
  name: string,
): void => {
  listeners.get(name)?.({});
};

describe("analytics", () => {
  it("consent gates anonymous pageviews and strips private URL data", () => {
    const { controller, captures, listeners, win } = fixture();
    controller.page({ path: "/en/", locale: "en" });
    expect(captures).toHaveLength(0);
    click(listeners, "allow");
    expect(captures[0]?.body.event).toBe("$pageview");
    expect(captures[0]?.body.properties["$current_url"]).toBe("https://isagentready.com/en/");
    expect(captures[0]?.body.properties["$referring_domain"]).toBe("google.com");
    expect(captures[0]?.body.properties["$process_person_profile"]).toBe(false);
    expect(captures[0]?.options.credentials).toBe("omit");
    expect(captures[0]?.options.referrerPolicy).toBe("no-referrer");
    expect(JSON.stringify(captures)).not.toMatch(/secret|private|email=/);
    expect(win.sessionStorage.values.size).toBeGreaterThan(0);
  });

  it("blocked browser storage cannot prevent scanning or consent controls from working", () => {
    const control = fixture();
    control.controller.page({ path: "/en/", locale: "en" });
    click(control.listeners, "allow");
    expect(control.captures[0]?.body.event).toBe("$pageview");

    expect(() => {
      const { controller, listeners, captures } = fixture({ storageUnavailable: true });
      controller.page({ path: "/en/", locale: "en" });
      click(listeners, "allow");
      click(listeners, "settings");
      click(listeners, "decline");
      controller.requested({
        scan_id: "local",
        request_id: "request",
        result: "created",
        origin_type: "home",
      });
      controller.result({ scan_id: "local", status: "completed" });
      expect(captures).toHaveLength(0);
    }).not.toThrow();
  });

  it("sessions use UUIDv7, rotate on inactivity and preserve known entry sources", () => {
    let time = 1791460800000;
    const { controller, captures, listeners, win } = fixture({ Date: { now: () => time } });
    controller.page({ path: "/en/", locale: "en" });
    click(listeners, "allow");
    const sessionValue = captures[0]?.body.properties["$session_id"];
    const session = typeof sessionValue === "string" ? sessionValue : "";
    expect(session).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(Number.parseInt(session.replaceAll("-", "").slice(0, 12), 16)).toBe(time);
    expect(captures[0]?.body.properties["traffic_source"]).toBe("google");
    expect(captures[0]?.body.properties["$device_type"]).toBe("Desktop");
    win.location.pathname = "/en/about";
    controller.page({ path: "/en/about", locale: "en" });
    expect(captures.at(-1)?.body.properties["$session_id"]).toBe(session);
    time += 31 * 60 * 1000;
    win.location.pathname = "/en/";
    controller.page({ path: "/en/", locale: "en" });
    expect(captures.at(-1)?.body.properties["$session_id"]).not.toBe(session);
  });

  it("unknown referrers stay private and tracking can be withdrawn", () => {
    const { controller, captures, listeners, win } = fixture({
      referrer: "https://alice.private-company.example/access/token",
    });
    controller.page({ path: "/en/", locale: "en" });
    click(listeners, "allow");
    expect(captures[0]?.body.properties["traffic_source"]).toBe("other");
    expect(JSON.stringify(captures)).not.toMatch(/alice|private-company|token/);
    click(listeners, "decline");
    win.location.pathname = "/en/about";
    controller.page({ path: "/en/about", locale: "en" });
    controller.requested({
      scan_id: "local",
      request_id: "request",
      result: "created",
      origin_type: "home",
    });
    expect(captures).toHaveLength(1);
    expect(win.sessionStorage.values.size).toBe(0);

    for (const navigator of [{ doNotTrack: "1" }, { globalPrivacyControl: true }]) {
      const blocked = fixture({ navigator });
      blocked.controller.page({ path: "/en/", locale: "en" });
      click(blocked.listeners, "allow");
      expect(blocked.captures).toHaveLength(0);
      expect(blocked.win.sessionStorage.values.size).toBe(0);
    }
  });

  it("accepted scans correlate locally, reuse attribution and emit one viewed outcome", () => {
    const { controller, captures, listeners, win } = fixture();
    controller.page({ path: "/en/blog/agent-guide", locale: "en", blog_slug: "agent-guide" });
    click(listeners, "allow");
    controller.result({ scan_id: "direct-report", status: "completed" });
    expect(captures).toHaveLength(1);
    controller.requested({
      scan_id: "local-only-scan",
      request_id: "local-request",
      result: "created",
      origin_type: "blog",
      blog_slug: "agent-guide",
    });
    win.location.pathname = "/en/scan/secret-domain.example";
    controller.page({ path: "/en/scan", locale: "en" });
    controller.result({ scan_id: "different-report", status: "completed" });
    controller.result({ scan_id: "local-only-scan", status: "running" });
    controller.result({ scan_id: "local-only-scan", status: "completed" });
    controller.result({ scan_id: "local-only-scan", status: "completed" });
    expect(captures.map((value) => value.body.event)).toEqual([
      "$pageview",
      "Scan requested",
      "$pageview",
      "Scan completed viewed",
    ]);
    expect(captures.at(-1)?.body.properties["origin_type"]).toBe("blog");
    expect(captures.at(-1)?.body.properties["blog_slug"]).toBe("agent-guide");
    expect(captures.at(-1)?.body.properties["locale"]).toBe("en");
    expect(captures.at(-1)?.body.properties["$device_type"]).toBe("Desktop");
    expect(JSON.stringify(captures)).not.toMatch(/local-only|local-request|secret-domain/);
  });

  it("withdrawal from another tab clears attribution and future capture", () => {
    const { controller, captures, listeners, win } = fixture();
    controller.page({ path: "/en/", locale: "en" });
    click(listeners, "allow");
    expect(captures[0]?.body.event).toBe("$pageview");
    win.localStorage.setItem(
      "iar:analytics-consent",
      JSON.stringify({ choice: "decline", expires: Date.now() + 10000 }),
    );
    listeners.get("storage")?.({ key: "iar:analytics-consent" });
    expect(win.sessionStorage.values.size).toBe(0);
    win.location.pathname = "/en/about";
    controller.page({ path: "/en/about", locale: "en" });
    expect(captures).toHaveLength(1);
  });

  it("declining overrides existing permission when saving the new preference fails", () => {
    const { controller, captures, listeners, win } = fixture();
    controller.page({ path: "/en/", locale: "en" });
    click(listeners, "allow");
    expect(captures[0]?.body.event).toBe("$pageview");
    win.localStorage.setItem = () => JSON.parse("{");
    win.localStorage.removeItem = () => JSON.parse("{");
    click(listeners, "decline");
    expect(captures).toHaveLength(1);
    win.location.pathname = "/en/about";
    controller.page({ path: "/en/about", locale: "en" });
    controller.requested({
      scan_id: "local",
      request_id: "request",
      result: "created",
      origin_type: "home",
    });
    expect(captures).toHaveLength(1);
    expect(win.sessionStorage.values.size).toBe(0);
  });

  it("About scan requests retain their source rather than being attributed to the home page", () => {
    const { controller, captures, listeners } = fixture();
    controller.page({ path: "/en/about", locale: "en" });
    click(listeners, "allow");
    controller.requested({
      scan_id: "local-about",
      request_id: "request-about",
      origin_type: "about",
      result: "created",
    });
    controller.result({ scan_id: "local-about", status: "failed" });
    expect(captures.map((value) => value.body.event)).toEqual([
      "$pageview",
      "Scan requested",
      "Scan failed viewed",
    ]);
    expect(captures.at(-1)?.body.properties["origin_type"]).toBe("about");
  });

  it("delayed loading preserves the original route and accepted scan event order", async () => {
    const { controller, captures, listeners, win } = fixture();
    click(listeners, "allow");
    const pending = deferred();
    const bridge = createAnalyticsBridge(pending.promise);
    bridge("view", { analyticsPage: JSON.stringify({ path: "/nl/", locale: "nl" }) }, "/nl/");
    bridge("requested", {
      scan_id: "local",
      request_id: "queued",
      result: "created",
      origin_type: "home",
    });
    win.location.pathname = "/nl/scan/private.example";
    bridge(
      "view",
      {
        analyticsPage: JSON.stringify({ path: "/nl/scan", locale: "nl" }),
        analyticsScanId: "local",
        analyticsScanStatus: "completed",
      },
      "/nl/scan/private.example",
    );
    expect(captures).toHaveLength(0);
    pending.resolve(controller);
    await Promise.resolve();
    await Promise.resolve();
    expect(captures.map((value) => value.body.event)).toEqual([
      "$pageview",
      "Scan requested",
      "$pageview",
      "Scan completed viewed",
    ]);
    expect(captures[0]?.body.properties["$pathname"]).toBe("/nl/");
    expect(captures[1]?.body.properties["locale"]).toBe("nl");
    expect(JSON.stringify(captures)).not.toMatch(/private.example|queued/);
  });

  it("startup backlog is bounded and failed imports close capture without blocking callers", async () => {
    const { controller, captures, listeners } = fixture();
    click(listeners, "allow");
    const pending = deferred();
    const bridge = createAnalyticsBridge(pending.promise);
    for (let index = 0; index < 500; index += 1) {
      bridge(
        "view",
        { analyticsPage: JSON.stringify({ path: "/en/scan", locale: "en" }) },
        `/en/scan/local-${index}.example`,
      );
    }
    expect(captures).toHaveLength(0);
    pending.resolve(controller);
    await settleImports();
    expect(captures).toHaveLength(32);
    expect(captures.at(-1)?.body.properties["$pathname"]).toBe("/en/scan");
    expect(JSON.stringify(captures)).not.toMatch(/local-/);

    const failed = createAnalyticsBridge(Promise.reject(new Error("Chunk unavailable")));
    failed(
      "view",
      { analyticsPage: JSON.stringify({ path: "/en/about", locale: "en" }) },
      "/en/about",
    );
    await Promise.resolve();
    failed("requested", {
      scan_id: "local",
      request_id: "request",
      result: "created",
      origin_type: "home",
    });
    expect(captures).toHaveLength(32);
  });
});
