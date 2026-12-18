// @vitest-environment happy-dom
import { overwriteGetLocale, type Locale } from "@isagentready/i18n";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { UnsubscribeLeadPage } from "../src/pages/leads/page.tsx";
import { methodologyVersionHead } from "../src/pages/methodology-page.tsx";
import { ContactView } from "../src/routes/$locale/contact.tsx";
import { PrivacyView } from "../src/routes/$locale/privacy.tsx";
import { AppNav } from "@isagentready/ui/layout/app-nav";
import { Footer } from "@isagentready/ui/layout/footer";
import { defaultShellConfig, shellSite, type PageContext } from "../src/shell/context.ts";
import { NotFoundPage, ServerErrorPage } from "../src/shell/error-pages.tsx";

const context: PageContext = { locale: "en", shell: defaultShellConfig };

let activeLocale: Locale = "en";
overwriteGetLocale(() => activeLocale);
afterEach(() => {
  activeLocale = "en";
});

describe("contact page UX", () => {
  it("uses two columns, with the channels left, and links to the developer pages", () => {
    const html = renderToStaticMarkup(<ContactView context={context} />);
    expect(html).toMatch(/<h1[^>]*>Contact<\/h1>/);
    expect(html).not.toMatch(/<h1[^>]*>CONTACT<\/h1>/);
    expect(html).toContain("lg:grid-cols-[614px_minmax(0,1fr)]");
    expect(html).toContain('href="/en/developers"');
    expect(html).toContain('href="/auth.md"');
    expect(html.slice(html.indexOf("</header>"))).not.toContain(">/<");
  });
});

describe("privacy page UX", () => {
  it("renders a sticky table of contents linked to section anchors", () => {
    const html = renderToStaticMarkup(<PrivacyView context={context} />);
    expect(html).toContain('id="privacy-toc"');
    expect(html.indexOf("<h1")).toBeLessThan(html.indexOf('id="privacy-toc"'));
    expect(html).toContain('href="#privacy-section-0"');
    expect(html).toContain('id="privacy-section-0"');
    expect(html).toContain('href="#privacy-contact"');
    expect(html).toContain('id="privacy-contact"');
  });
});

describe("leads confirmation contrast", () => {
  it("uses text-base-content/65 instead of opacity-60 on confirmation hint", () => {
    const html = renderToStaticMarkup(
      <UnsubscribeLeadPage locale="en" token="sample-token" outcome={null} />,
    );
    expect(html).not.toContain("opacity-60");
    expect(html).toContain("text-base-content/65");
  });
});

describe("404 and 500 error pages", () => {
  it("renders site header, footer, catalog copy and recovery links on 404", () => {
    activeLocale = "nl";
    const html = renderToStaticMarkup(<NotFoundPage locale="nl" />);
    expect(html).toContain('id="app-header"');
    expect(html).toContain("<footer");
    expect(html).toContain("Pagina niet gevonden");
    expect(html).toContain("Ontwikkelaars");
    expect(html).toContain("Ranglijst");
    expect(html).not.toContain(">Developers<");
    expect(html).not.toContain(">Rankings<");
    expect(html).not.toContain("opacity-60");
    expect(html).toContain("text-base-content/70");
    expect(html).toContain("focus-visible:outline-2");
    expect(html).toContain('href="/nl/tools"');
    expect(html).toContain('href="/nl/blog"');
    expect(html).toContain('href="/nl/developers"');
    expect(html).toContain('href="/nl/rankings"');
  });

  it("renders site header, footer, catalog copy and retry action on 500", () => {
    activeLocale = "en";
    const html = renderToStaticMarkup(<ServerErrorPage locale="en" />);
    expect(html).toContain('id="app-header"');
    expect(html).toContain("<footer");
    expect(html).toContain("Server error");
    expect(html).not.toContain("opacity-60");
    expect(html).toContain("text-base-content/70");
    expect(html).toContain("focus-visible:outline-2");
    expect(html).toContain("Try again");
  });
});

describe("research navigation visibility", () => {
  it("replaces Research with Methodology when no benchmark is published", () => {
    activeLocale = "en";
    const unpublished = shellSite({ ...defaultShellConfig, publishedBenchmark: false });
    const navHtml = renderToStaticMarkup(
      <>
        <AppNav locale="en" currentPath="/" siteConfig={unpublished} />
        <Footer locale="en" siteConfig={unpublished} />
      </>,
    );
    expect(navHtml).not.toContain("/en/research/state-of-agent-ready-web");
    expect(navHtml).toContain('href="/en/methodology"');
    expect(navHtml).toContain("Methodology");

    const published = shellSite({ ...defaultShellConfig, publishedBenchmark: true });
    const publishedHtml = renderToStaticMarkup(
      <>
        <AppNav locale="en" currentPath="/" siteConfig={published} />
        <Footer locale="en" siteConfig={published} />
      </>,
    );
    expect(publishedHtml).toContain('href="/en/research/state-of-agent-ready-web"');
    expect(publishedHtml).toContain("Research");
  });

  it("uses sentence-case Privacy heading and not-found head for missing methodology versions", () => {
    activeLocale = "en";
    const privacyHtml = renderToStaticMarkup(<PrivacyView context={context} />);
    expect(privacyHtml).toMatch(/<h1[^>]*>Privacy<\/h1>/);
    expect(privacyHtml).not.toMatch(/<h1[^>]*>PRIVACY<\/h1>/);

    const head = methodologyVersionHead(
      { context: { shell: defaultShellConfig, locale: "en" }, pathname: "/en/methodology/missing" },
      undefined,
    );
    expect(head.meta).toContainEqual({
      title: expect.stringContaining("Page not found"),
    });
    expect(head.meta).toContainEqual({ name: "robots", content: "noindex, follow" });
  });
});
