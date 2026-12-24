/**
 * The privacy statement names the present processors, the storage location and each cookie that
 * the server sets, in both languages. A claim that the system does not support stays out.
 */
import { describe, expect, it } from "vite-plus/test";
import { privacyCopy } from "../src/pages/page-copy.ts";
import { LINK_COOKIE, NOTICE_COOKIE, SESSION_COOKIE } from "../src/server/monitoring.ts";
import { ACCESS_COOKIE, OWNER_COOKIE } from "../src/server/site-audits.ts";
import { TOOL_SESSION_COOKIE } from "../src/server/tools.ts";

const languages = [
  {
    locale: "en",
    emailedReports: "Emailed reports and leads",
    oldLinkLifetime: "90 days",
    agreement: "data processing agreement",
    euClaim: "within the EU",
    location: "Western Europe",
  },
  {
    locale: "nl",
    emailedReports: "Rapporten per e-mail en leads",
    oldLinkLifetime: "90 dagen",
    agreement: "verwerkersovereenkomst",
    euClaim: "binnen de EU",
    location: "West-Europa",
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
  const { sections } = privacyCopy(language.locale);
  const text = sections.map((section) => section.body).join("\n");

  it.each(["Fly.io", "Tigris", "Sentry", "_isagentready_key"])("does not name %s", (name) => {
    expect(text).not.toContain(name);
  });

  it("does not give the old lifetime of an unsubscribe link", () => {
    const body = sections.find((section) => section.title === language.emailedReports)?.body;
    expect(body).toBeDefined();
    expect(body).not.toContain(language.oldLinkLifetime);
  });

  it("makes no claim about processing agreements or processing in the EU only", () => {
    expect(text.toLowerCase()).not.toContain(language.agreement);
    expect(text).not.toContain(language.euClaim);
  });

  it.each(["Cloudflare", "Resend", "Stripe", "PostHog", "Fallow Cloud", language.location])(
    "names %s",
    (name) => {
      expect(text).toContain(name);
    },
  );

  it.each(cookies)("names the cookie %s", (cookie) => {
    expect(text).toContain(cookie);
  });
});
