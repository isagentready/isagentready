// @vitest-environment happy-dom
/**
 * A direct load of a missing page renders the standalone error page. That page must install the
 * analytics client, or the settings button of the footer stays hidden and opens nothing (#294).
 */
import { overwriteGetLocale } from "@isagentready/i18n";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { AnalyticsConsent } from "../src/shell/analytics.tsx";
import { defaultShellConfig, type ShellConfig } from "../src/shell/context.ts";
import { NotFoundPage, ServerErrorPage } from "../src/shell/error-pages.tsx";
import { InsidePageLayoutContext } from "../src/shell/page-layout.tsx";

overwriteGetLocale(() => "en");

const analyticsOn: ShellConfig = {
  ...defaultShellConfig,
  analytics: { token: "phc_public_client_key", host: "https://eu.i.posthog.com" },
};

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-analytics-controls");
});

describe("the analytics client on the standalone error page", () => {
  it("renders the page element without page data, so no page view leaves the browser", () => {
    const html = renderToStaticMarkup(<NotFoundPage locale="en" shell={analyticsOn} />);
    expect(html).toMatch(/<div id="analytics-page" hidden="" data-analytics-page="null"/);
    expect(renderToStaticMarkup(<ServerErrorPage locale="nl" shell={analyticsOn} />)).toContain(
      'id="analytics-page"',
    );
  });

  it("does not render a second page element inside the page layout", () => {
    const html = renderToStaticMarkup(
      <InsidePageLayoutContext.Provider value={true}>
        <NotFoundPage locale="en" shell={analyticsOn} />
      </InsidePageLayoutContext.Provider>,
    );
    expect(html).not.toContain('id="analytics-page"');
  });

  it("shows the settings control, and a click opens the consent banner", async () => {
    localStorage.setItem(
      "iar:analytics-consent",
      JSON.stringify({ choice: "decline", expires: Date.now() + 86_400_000 }),
    );
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <>
          <NotFoundPage locale="en" shell={analyticsOn} />
          <AnalyticsConsent locale="en" />
        </>,
      );
      await Promise.resolve();
    });
    expect(document.documentElement.hasAttribute("data-analytics-controls")).toBe(true);
    const settings = document.querySelector<HTMLButtonElement>("[data-analytics-settings]");
    const banner = document.getElementById("analytics-consent");
    expect(settings).not.toBeNull();
    await act(async () => {
      settings?.click();
      await Promise.resolve();
    });
    expect(banner?.hidden).toBe(false);
  });
});
