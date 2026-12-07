import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { NavCard } from "../src/cards/nav-card.tsx";

describe("NavCard", () => {
  it("renders h3 by default and supports h2 via headingLevel", () => {
    const defaultHtml = renderToStaticMarkup(
      <NavCard
        editorial
        label="Tool"
        heading="Robots.txt tester"
        href="/en/tools/robots-txt-tester"
      >
        Check crawlers.
      </NavCard>,
    );
    expect(defaultHtml).toContain("<h3");
    expect(defaultHtml).not.toContain("<h2");

    const h2Html = renderToStaticMarkup(
      <NavCard
        editorial
        label="Tool"
        heading="Robots.txt tester"
        headingLevel="h2"
        href="/en/tools/robots-txt-tester"
      >
        Check crawlers.
      </NavCard>,
    );
    expect(h2Html).toContain("<h2");
    expect(h2Html).not.toContain("<h3");
  });

  it("renders a decorative icon badge when icon is set", () => {
    const html = renderToStaticMarkup(
      <NavCard
        editorial
        icon="ph-robot-duotone"
        label="Crawler access"
        heading="Robots.txt tester"
        headingLevel="h2"
        href="/en/tools/robots-txt-tester"
      >
        Check crawlers.
      </NavCard>,
    );
    expect(html).toContain("ph-robot-duotone");
    expect(html).toContain('aria-hidden="true"');
  });
});
