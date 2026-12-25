/**
 * The privacy statement names the present processors, the storage location and each cookie that
 * the server sets, in both languages. A claim that the system does not support stays out.
 */
import { describe, expect, it } from "vite-plus/test";
import { privacyCopy } from "../src/pages/page-copy.ts";
import { LINK_COOKIE, NOTICE_COOKIE, SESSION_COOKIE } from "../src/server/monitoring.ts";
import { ACCESS_COOKIE, OWNER_COOKIE } from "../src/server/site-audit-cookies.ts";
import { TOOL_SESSION_COOKIE } from "../src/server/tools.ts";

const languages = [
  {
    locale: "en",
    emailedReports: "Emailed reports and leads",
    oldLinkLifetime: "90 days",
    linkLifetime: "10 years",
    agreement: "data processing agreement",
    euClaim: "within the eu",
    vaguePeriods: ["one year", "a limited period"],
    location: "Western Europe",
    logRetention: "7 days",
    analyticsHost: "PostHog (EU hosting)",
  },
  {
    locale: "nl",
    emailedReports: "Rapporten per e-mail en leads",
    oldLinkLifetime: "90 dagen",
    linkLifetime: "10 jaar",
    agreement: "verwerkersovereenkomst",
    euClaim: "binnen de eu",
    vaguePeriods: ["een jaar", "een beperkte periode"],
    location: "West-Europa",
    logRetention: "7 dagen",
    analyticsHost: "PostHog (EU-hosting)",
  },
] as const;

const cookies = [
  TOOL_SESSION_COOKIE,
  SESSION_COOKIE,
  LINK_COOKIE,
  NOTICE_COOKIE,
  OWNER_COOKIE,
  ACCESS_COOKIE,
];

describe.each(languages)("the facts of the privacy statement ($locale)", (language) => {
  const { intro, sections } = privacyCopy(language.locale);
  const text = [intro, ...sections.map((section) => section.body)].join("\n");

  it.each(["Fly.io", "Tigris", "Sentry", "_isagentready_key", "[Owner to confirm"])(
    "does not hold %s",
    (name) => {
      expect(text).not.toContain(name);
    },
  );

  it.each(language.vaguePeriods)("does not give the unmeasured period %s", (period) => {
    expect(text.toLowerCase()).not.toContain(period);
  });

  it("gives the present lifetime of an unsubscribe link", () => {
    const body = sections.find((section) => section.title === language.emailedReports)?.body;
    expect(body).toContain(language.linkLifetime);
    expect(body).not.toContain(language.oldLinkLifetime);
  });

  it("makes no claim about processing agreements or processing in the EU only", () => {
    expect(text.toLowerCase()).not.toContain(language.agreement);
    expect(text.toLowerCase()).not.toContain(language.euClaim);
  });

  it.each([
    "Cloudflare",
    "Cloudflare D1",
    "Cloudflare R2",
    "Cloudflare Workers Observability",
    "Resend",
    "Stripe",
    "Fallow Cloud",
    "WEUR",
    language.location,
    language.logRetention,
    language.analyticsHost,
  ])("names %s", (name) => {
    expect(text).toContain(name);
  });

  it.each(cookies)("names the cookie %s", (cookie) => {
    expect(text).toContain(cookie);
  });
});
