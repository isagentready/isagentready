/**
 * Verifies that `CONTACT_EMAIL` flows from Worker environment through `shellConfig`
 * to both the Contact page (`mailto:` link) and the Organization JSON-LD (`contactPoint.email`).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { ContactView } from "../src/routes/$locale/contact.tsx";
import { shellConfig } from "../src/shell/config.ts";
import type { PageContext } from "../src/shell/context.ts";
import { pageHead } from "../src/shell/head.ts";

describe("CONTACT_EMAIL wiring", () => {
  it("renders CONTACT_EMAIL on the contact page and in Organization JSON-LD", () => {
    const shell = shellConfig({ CONTACT_EMAIL: "hello@isagentready.com" }, "isagentready");
    const context: PageContext = { shell, locale: "en" };

    const html = renderToStaticMarkup(<ContactView context={context} />);
    expect(html).toContain('href="mailto:hello@isagentready.com"');
    expect(html).toContain("hello@isagentready.com");

    const head = pageHead({ context, pathname: "/en/contact" });
    const jsonLd = head.scripts.find((script) => script?.type === "application/ld+json")?.children;
    expect(typeof jsonLd).toBe("string");
    expect(jsonLd).toContain('"email":"hello@isagentready.com"');
  });

  it("omits the contact e-mail when CONTACT_EMAIL is unset", () => {
    const shell = shellConfig({}, "isagentready");
    const context: PageContext = { shell, locale: "en" };

    const html = renderToStaticMarkup(<ContactView context={context} />);
    expect(html).not.toContain("mailto:");

    const head = pageHead({ context, pathname: "/en/contact" });
    const jsonLd = head.scripts.find((script) => script?.type === "application/ld+json")?.children;
    expect(typeof jsonLd).toBe("string");
    expect(jsonLd).not.toContain('"email":');
  });
});
