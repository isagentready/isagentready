/**
 * The scanner identity page shows the values that the code sends, and its change list agrees with
 * them. A change of a user agent or of a JA4 value without a new entry fails here. The tests read
 * the rendered text, so a page that drops a value or the change list fails too.
 */
import { scannerJa4, scannerJa4WithoutSni } from "@isagentready/outbound-transport/tls-profile";
import { defaultFetcherConfig } from "@isagentready/scanner/fetcher";
import { auditUserAgent } from "@isagentready/scanner/identity";
import { formatDayFirst } from "@isagentready/ui/format-date";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { ScannerIdentityView } from "../src/routes/$locale/scanner-identity.tsx";
import { identityChanges } from "../src/pages/scanner-identity.ts";
import { shellConfig } from "../src/shell/config.ts";
import type { PageContext } from "../src/shell/context.ts";

const locales = ["en", "nl"] as const;

const render = (locale: PageContext["locale"]): string =>
  renderToStaticMarkup(
    <ScannerIdentityView context={{ shell: shellConfig({}, "isagentready"), locale }} />,
  );

type HtmlNode = DefaultTreeAdapterMap["childNode"];

/** The text of a node and its children, one space between elements. */
const textOf = (node: HtmlNode): string =>
  node.nodeName === "#text" && "value" in node
    ? node.value
    : "childNodes" in node
      ? node.childNodes.map(textOf).join(" ")
      : "";

/** The visible text of an HTML fragment, with the entities decoded. */
const text = (html: string): string =>
  parseFragment(html).childNodes.map(textOf).join(" ").replaceAll(/\s+/gu, " ");

/** The HTML of each rendered change entry, in the order of the page. */
const renderedChanges = (html: string): ReadonlyArray<string> =>
  html.match(/<li data-identity-change="[a-z]+"[\s\S]*?<\/li>/gu) ?? [];

/** The HTML of one section of the page. */
const section = (html: string, id: string): string =>
  html.match(new RegExp(`<section id="${id}"[\\s\\S]*?</section>`, "u"))?.[0] ?? "";

const current = {
  scannerUserAgent: defaultFetcherConfig.userAgent,
  auditUserAgent,
  ja4: scannerJa4,
  ja4WithoutSni: scannerJa4WithoutSni,
};

describe("scanner identity page", () => {
  it.each(locales)("shows the user agents and the JA4 values as text in /%s", (locale) => {
    const html = render(locale);
    expect(text(section(html, "user-agent"))).toContain(current.scannerUserAgent);
    expect(text(section(html, "user-agent"))).toContain(current.auditUserAgent);
    expect(text(section(html, "ja4"))).toContain(current.ja4);
    expect(text(section(html, "ja4"))).toContain(current.ja4WithoutSni);
    for (const id of ["user-agent", "ja4", "ip-addresses", "other-requests", "changes"]) {
      expect(html).toContain(`href="#${id}"`);
      expect(section(html, id)).not.toBe("");
    }
  });

  const scope = {
    en: {
      ip: "IPv4 address in standard notation",
      http: "A request over plain HTTP has only the user agent.",
      other: "Other kinds of requests can reach your site. For example:",
      file: "When you verify a monitored site with a file",
    },
    nl: {
      ip: "IPv4-adres in standaardnotatie",
      http: "Een verzoek over gewone HTTP heeft alleen de user agent.",
      other: "Ook andere soorten verzoeken kunnen je site bereiken. Bijvoorbeeld:",
      file: "Verifieer je een gemonitorde site met een bestand",
    },
  } as const;

  it.each(locales)("limits each claim to the requests it covers in /%s", (locale) => {
    const html = render(locale);
    expect(text(section(html, "ja4"))).toContain(scope[locale].ip);
    expect(text(section(html, "ip-addresses"))).toContain(scope[locale].http);
    expect(text(section(html, "other-requests"))).toContain(scope[locale].other);
    expect(text(section(html, "other-requests"))).toContain(scope[locale].file);
  });

  it.each(locales)("names the ownership check and the favicon request in /%s", (locale) => {
    const other = text(section(render(locale), "other-requests"));
    expect(other).toContain("/.well-known/isagentready-verification.txt");
    expect(other).not.toContain("mint/1.11.0");
    expect(other).toContain(locale === "en" ? "audit user agent" : "user agent van audits");
    expect(other).toContain("/favicon.ico");
  });

  it.each(locales)("renders each change with its values in /%s", (locale) => {
    const entries = renderedChanges(section(render(locale), "changes"));
    expect(entries).toHaveLength(identityChanges.length);
    entries.forEach((entry, index) => {
      const change = identityChanges[index];
      expect(change).toBeDefined();
      if (change === undefined) return;
      const visible = text(entry);
      expect(entry).toContain(`dateTime="${change.date}"`);
      expect(visible).toContain(formatDayFirst(change.date, locale));
      expect(visible).toContain(change.summary[locale]);
      for (const value of [
        change.scannerUserAgent,
        change.auditUserAgent,
        change.ja4,
        change.ja4WithoutSni,
      ]) {
        expect(visible).toContain(value);
      }
    });
  });

  it("lists the changes newest first", () => {
    const dates = identityChanges.map((change) => change.date);
    expect(dates).toEqual(dates.toSorted().toReversed());
    for (const date of dates) expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
  });

  it("has a live entry with the values that the code sends", () => {
    const newestLive = identityChanges.find((change) => change.status === "live");
    expect(newestLive).toEqual(expect.objectContaining(current));
  });

  it("puts each planned entry before the live entries", () => {
    const firstLive = identityChanges.findIndex((change) => change.status === "live");
    const lastPlanned = identityChanges.findLastIndex((change) => change.status === "planned");
    expect(lastPlanned).toBeLessThan(firstLive);
  });
});
