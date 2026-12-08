// @vitest-environment happy-dom
/**
 * The standalone error page installs the analytics client, but it must not send a page view.
 * An error path can hold a private URL. A public page in the same session is the positive control.
 * The file stands alone: the analytics client installs once per module.
 */
import { overwriteGetLocale } from "@isagentready/i18n";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { AnalyticsConsent, AnalyticsPageElement } from "../src/shell/analytics.tsx";
import { defaultShellConfig, type ShellConfig } from "../src/shell/context.ts";
import { NotFoundPage } from "../src/shell/error-pages.tsx";

overwriteGetLocale(() => "en");

const analyticsOn: ShellConfig = {
  ...defaultShellConfig,
  analytics: { token: "phc_public_client_key", host: "https://eu.i.posthog.com" },
};

/** The events of the captured requests to the analytics host. */
const capturedEvents = (spy: ReturnType<typeof vi.fn>): ReadonlyArray<unknown> =>
  spy.mock.calls.map((call: ReadonlyArray<unknown>) => {
    const init: unknown = call[1];
    const body =
      typeof init === "object" && init !== null && "body" in init ? String(init.body) : "{}";
    const parsed: unknown = JSON.parse(body);
    return parsed;
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the page view of the standalone error page", () => {
  it("sends no page view after Allow, and a public page after that sends one", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const spy = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", spy);
    history.replaceState(null, "", "/en/blog/private-error-path");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <>
          <NotFoundPage locale="en" shell={analyticsOn} />
          <AnalyticsConsent locale="en" />
        </>,
      );
      await Promise.resolve();
    });

    const allow = document.querySelector<HTMLButtonElement>("[data-analytics-allow]");
    expect(allow).not.toBeNull();
    await act(async () => {
      allow?.click();
      await Promise.resolve();
    });
    expect(capturedEvents(spy)).toEqual([]);

    history.replaceState(null, "", "/en/about");
    await act(async () => {
      root.render(
        <AnalyticsPageElement
          config={analyticsOn.analytics}
          page={{ path: "/en/about", locale: "en" }}
        />,
      );
      await Promise.resolve();
    });
    const events = capturedEvents(spy);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      event: "$pageview",
      properties: { $pathname: "/en/about" },
    });
    expect(JSON.stringify(events)).not.toContain("private-error-path");
    act(() => root.unmount());
  });
});
