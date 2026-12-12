// @vitest-environment happy-dom
/**
 * Methodology and checkpoint pages are public pages: they send `$pageview` and `snippet_copied`
 * events with consent, keeping the verified checkpoint id or methodology version in `$pathname`.
 * Failed or unverified lookups send nothing.
 * Standalone file: the analytics client installs once per module.
 */
import { overwriteGetLocale, isLocale, type Locale } from "@isagentready/i18n";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  notFound,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { VerifySection } from "../src/pages/checkpoint-page.tsx";
import { AnalyticsConsent, analyticsPage } from "../src/shell/analytics.tsx";
import { defaultShellConfig, type ShellConfig } from "../src/shell/context.ts";
import { NotFoundPage, ServerErrorPage } from "../src/shell/error-pages.tsx";
import { PageLayout } from "../src/shell/page-layout.tsx";

overwriteGetLocale(() => "en");

const analyticsOn: ShellConfig = {
  ...defaultShellConfig,
  analytics: { token: "phc_public_client_key", host: "https://eu.i.posthog.com" },
};

type Context = { readonly shell: ShellConfig };

const rootRoute = createRootRouteWithContext<Context>()({
  component: (): ReactElement => (
    <>
      <Outlet />
      <AnalyticsConsent locale="en" />
    </>
  ),
});

const localeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "$locale",
  params: {
    parse: (raw): { readonly locale: Locale } | false =>
      isLocale(raw.locale) ? { locale: raw.locale } : false,
    stringify: (params) => ({ locale: params.locale }),
  },
  beforeLoad: ({ params }) => ({ locale: params.locale }),
  component: PageLayout,
  notFoundComponent: (): ReactElement => <NotFoundPage locale="en" shell={analyticsOn} />,
});

const methodologyIndexRoute = createRoute({
  getParentRoute: () => localeRoute,
  path: "methodology/",
  loader: () => Promise.reject("lookup failed"),
  component: (): ReactElement => <h1>Methodology</h1>,
});

const methodologyVersionRoute = createRoute({
  getParentRoute: () => localeRoute,
  path: "methodology/$version",
  loader: ({ params }) => {
    if (params.version === "2099-01-01") {
      return Promise.reject("lookup failed");
    }
    return params.version === "2026-10-30" ? { version: "2026-10-30" } : notFound();
  },
  component: (): ReactElement => <h1>Methodology 2026-10-30</h1>,
});

const checkpointRoute = createRoute({
  getParentRoute: () => localeRoute,
  path: "methodology/checkpoints/$id",
  loader: ({ params }) => {
    if (params.id === "ia.review-marker") {
      return Promise.reject("lookup failed");
    }
    return params.id === "ia.robots-txt"
      ? { kind: "found", data: { definition: { id: "ia.robots-txt" } } }
      : notFound();
  },
  component: (): ReactElement => (
    <VerifySection
      verify={{
        command: "curl -sI https://example.com/robots.txt",
        expect: "HTTP 200 with plain text rules",
        rescan: "npx isagentready scan https://example.com --checkpoint ia.robots-txt",
      }}
    />
  ),
});

const routeTree = rootRoute.addChildren([
  localeRoute.addChildren([methodologyIndexRoute, methodologyVersionRoute, checkpointRoute]),
]);

type CapturedEvent = {
  readonly event?: string;
  readonly properties?: Readonly<Record<string, unknown>>;
};

const capturedEvents = (spy: ReturnType<typeof vi.fn>): ReadonlyArray<CapturedEvent> =>
  spy.mock.calls.map((call: ReadonlyArray<unknown>): CapturedEvent => {
    const init: unknown = call[1];
    const body =
      typeof init === "object" && init !== null && "body" in init ? String(init.body) : "{}";
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== "object" || parsed === null) {
      return {};
    }
    const event = Reflect.get(parsed, "event");
    const properties = Reflect.get(parsed, "properties");
    return {
      ...(typeof event === "string" ? { event } : {}),
      ...(typeof properties === "object" && properties !== null
        ? { properties: Object.fromEntries(Object.entries(properties)) }
        : {}),
    };
  });

const settle = async (): Promise<void> => {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
};

let root: Root | null = null;
let spy = vi.fn(async () => new Response("{}"));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  spy = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", spy);
  localStorage.setItem(
    "iar:analytics-consent",
    JSON.stringify({ choice: "allow", expires: Date.now() + 86_400_000 }),
  );
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const mount = async (path: string): Promise<void> => {
  history.replaceState(null, "", path);
  const router = createRouter({
    routeTree,
    context: { shell: analyticsOn },
    defaultErrorComponent: (): ReactElement => <ServerErrorPage locale="en" shell={analyticsOn} />,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(<RouterProvider router={router} />);
    await settle();
  });
};

describe("analyticsPage for methodology paths", () => {
  it("keeps the /methodology index path", () => {
    expect(analyticsPage("en", "/methodology", undefined)).toEqual({
      path: "/en/methodology",
      locale: "en",
    });
    expect(analyticsPage("nl", "/methodology", undefined)).toEqual({
      path: "/nl/methodology",
      locale: "nl",
    });
  });

  it("uses verified methodology version and checkpoint ids", () => {
    expect(
      analyticsPage("en", "/methodology/2026-10-30", { methodologyVersion: "2026-10-30" }),
    ).toEqual({ path: "/en/methodology/2026-10-30", locale: "en" });
    expect(analyticsPage("nl", "/methodology/2027-01", { methodologyVersion: "2027-01" })).toEqual({
      path: "/nl/methodology/2027-01",
      locale: "nl",
    });
    expect(
      analyticsPage("en", "/methodology/checkpoints/ia.robots-txt", {
        checkpointId: "ia.robots-txt",
      }),
    ).toEqual({ path: "/en/methodology/checkpoints/ia.robots-txt", locale: "en" });
    expect(
      analyticsPage("nl", "/methodology/checkpoints/ia.a2a-agent-card", {
        checkpointId: "ia.a2a-agent-card",
      }),
    ).toEqual({ path: "/nl/methodology/checkpoints/ia.a2a-agent-card", locale: "nl" });
  });

  it.each([
    "/methodology/checkpoints/ia.review-marker",
    "/methodology/checkpoints/example.com",
    "/methodology/checkpoints/ia.robots-txt/extra",
    "/methodology/checkpoints/1.1",
    "/methodology/checkpoints",
    "/methodology/2026-10-30",
    "/methodology/not-a-version",
    "/methodology/2026-10-30/extra",
  ])("returns null for unverified methodology path %s", (path) => {
    expect(analyticsPage("en", path, {})).toBeNull();
  });

  it("rejects malformed verified ids", () => {
    expect(
      analyticsPage("en", "/methodology/checkpoints/example.com", { checkpointId: "example.com" }),
    ).toBeNull();
    expect(
      analyticsPage("en", "/methodology/not-a-version", { methodologyVersion: "not-a-version" }),
    ).toBeNull();
  });
});

describe("checkpoint and methodology page analytics events", () => {
  it("sends a pageview and snippet_copied events for Verify and Rescan commands", async () => {
    await mount("/en/methodology/checkpoints/ia.robots-txt");

    const pageviews = capturedEvents(spy).filter((item) => item.event === "$pageview");
    expect(pageviews).toHaveLength(1);
    expect(pageviews[0]).toMatchObject({
      event: "$pageview",
      properties: {
        $pathname: "/en/methodology/checkpoints/ia.robots-txt",
        locale: "en",
      },
    });

    const buttons = document.querySelectorAll<HTMLButtonElement>("button[data-copy-snippet]");
    expect(buttons).toHaveLength(2);
    await act(async () => {
      for (const button of buttons) {
        button.click();
      }
      await settle();
    });

    const copies = capturedEvents(spy).filter((item) => item.event === "snippet_copied");
    expect(copies).toHaveLength(2);
    expect(copies[0]).toMatchObject({
      event: "snippet_copied",
      properties: {
        snippet: "command",
        $pathname: "/en/methodology/checkpoints/ia.robots-txt",
        locale: "en",
      },
    });
    expect(copies[1]).toMatchObject({
      event: "snippet_copied",
      properties: {
        snippet: "command",
        $pathname: "/en/methodology/checkpoints/ia.robots-txt",
        locale: "en",
      },
    });
  });

  it("sends a pageview for a verified methodology version", async () => {
    await mount("/en/methodology/2026-10-30");
    const pageviews = capturedEvents(spy).filter((item) => item.event === "$pageview");
    expect(pageviews).toHaveLength(1);
    expect(pageviews[0]).toMatchObject({
      event: "$pageview",
      properties: {
        $pathname: "/en/methodology/2026-10-30",
        locale: "en",
      },
    });
  });

  it("sends no pageview for a missing checkpoint id", async () => {
    await mount("/en/methodology/checkpoints/ia.unknown-checkpoint");
    expect(document.body.textContent).toContain("404");
    expect(capturedEvents(spy)).toEqual([]);
  });

  it("sends no pageview when the checkpoint loader rejects", async () => {
    await mount("/en/methodology/checkpoints/ia.review-marker");
    expect(document.body.textContent).toContain("500");
    expect(capturedEvents(spy)).toEqual([]);
  });

  it("sends no pageview when the methodology version loader rejects", async () => {
    await mount("/en/methodology/2099-01-01");
    expect(document.body.textContent).toContain("500");
    expect(capturedEvents(spy)).toEqual([]);
  });

  it("sends no pageview when the methodology index loader rejects", async () => {
    await mount("/en/methodology/");
    expect(document.body.textContent).toContain("500");
    expect(capturedEvents(spy)).toEqual([]);
  });
});
