/**
 * The PostHog configuration from the stage to the page: the bindings of the
 * web Worker, the shell configuration and the consent controls of the root
 * layout. A preview stage has no token, so the page has no analytics and no
 * consent controls. Production has the token, so the page has both, as Phoenix.
 */
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { analyticsBindings } from "../src/shell/analytics-bindings.ts";
import { AnalyticsConsent, AnalyticsSettingsButton } from "../src/shell/analytics.tsx";
import { shellConfig } from "../src/shell/config.ts";

/** The values that a stage binds to the web Worker. */
const bound = (stage: Readonly<Record<string, string>>) =>
  Effect.runSync(Config.all(analyticsBindings).parse(ConfigProvider.fromUnknown(stage)));

const production = {
  POSTHOG_PROJECT_TOKEN: "phc_public_client_key",
  POSTHOG_HOST: "https://eu.i.posthog.com",
};

describe("the analytics bindings of the web Worker", () => {
  it("binds empty values on a preview stage, so analytics stays off", () => {
    const env = bound({});
    expect(env).toEqual({ POSTHOG_PROJECT_TOKEN: "", POSTHOG_HOST: "" });
    expect(shellConfig(env, "isagentready").analytics).toBeNull();
  });

  it("binds the token and the host of production, so analytics is on", () => {
    const env = bound(production);
    expect(env).toEqual(production);
    expect(shellConfig(env, "isagentready").analytics).toEqual({
      token: "phc_public_client_key",
      host: "https://eu.i.posthog.com",
    });
  });

  it("keeps analytics off on another site and for a host that Phoenix does not allow", () => {
    expect(shellConfig(bound(production), "webmcpaudit").analytics).toBeNull();
    const other = bound({ ...production, POSTHOG_HOST: "https://us.i.posthog.com" });
    expect(shellConfig(other, "isagentready").analytics).toBeNull();
  });
});

describe("the consent controls", () => {
  it("render the hidden banner, and the settings button of the footer", () => {
    const html = renderToString(<AnalyticsConsent locale="nl" />);
    expect(html).toMatch(/<section[^>]*id="analytics-consent"[^>]*hidden/);
    const button = renderToString(<AnalyticsSettingsButton locale="nl" />);
    expect(button).toMatch(/<button[^>]*data-analytics-settings=""/);
    expect(button).toContain("Analyticsinstellingen");
  });
});
