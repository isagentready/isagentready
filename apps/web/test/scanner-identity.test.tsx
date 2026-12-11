/**
 * The scanner identity page shows the values that the code sends, and its change list agrees with
 * them. A change of a user agent or of the JA4 fingerprint without a new entry fails here.
 */
import { scannerJa4 } from "@isagentready/outbound-transport/tls-profile";
import { defaultFetcherConfig } from "@isagentready/scanner/fetcher";
import { auditUserAgent } from "@isagentready/scanner/identity";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { ScannerIdentityView } from "../src/routes/$locale/scanner-identity.tsx";
import { identityChanges } from "../src/pages/scanner-identity.ts";
import { shellConfig } from "../src/shell/config.ts";
import type { PageContext } from "../src/shell/context.ts";

const render = (locale: PageContext["locale"]): string =>
  renderToStaticMarkup(
    <ScannerIdentityView context={{ shell: shellConfig({}, "isagentready"), locale }} />,
  );

const escaped = (text: string): string => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

describe("scanner identity page", () => {
  it.each(["en", "nl"] as const)("shows the user agents and the JA4 value in /%s", (locale) => {
    const html = render(locale);
    for (const value of [defaultFetcherConfig.userAgent, auditUserAgent, scannerJa4]) {
      expect(html).toContain(`data-identity-value="${escaped(value)}"`);
    }
    for (const id of ["user-agent", "ja4", "ip-addresses", "changes"]) {
      expect(html).toContain(`href="#${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
  });

  it("lists the changes newest first", () => {
    const dates = identityChanges.map((change) => change.date);
    expect(dates).toEqual(dates.toSorted().toReversed());
    for (const date of dates) expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("has a live entry with the values that the code sends", () => {
    const newestLive = identityChanges.find((change) => change.status === "live");
    expect(newestLive).toEqual(
      expect.objectContaining({
        scannerUserAgent: defaultFetcherConfig.userAgent,
        auditUserAgent,
        ja4: scannerJa4,
      }),
    );
  });

  it("puts each planned entry before the live entries", () => {
    const firstLive = identityChanges.findIndex((change) => change.status === "live");
    const lastPlanned = identityChanges.findLastIndex((change) => change.status === "planned");
    expect(lastPlanned).toBeLessThan(firstLive);
  });
});
