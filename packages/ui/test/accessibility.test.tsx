import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { Callout } from "../src/atoms/callout.tsx";
import { CodeBlock } from "../src/atoms/code-block.tsx";
import { Pagination } from "../src/atoms/pagination.tsx";
import { Tabs } from "../src/atoms/tabs.tsx";
import { TextLink } from "../src/atoms/text-link.tsx";
import { RankingRow } from "../src/features/ranking-row.tsx";
import { AppNav } from "../src/layout/app-nav.tsx";
import { Footer } from "../src/layout/footer.tsx";

describe("Callout accessibility and contrast", () => {
  it("renders a note container instead of an aside landmark", () => {
    const html = renderToStaticMarkup(<Callout type="note">Check robots.txt first.</Callout>);
    expect(html).toContain('<div role="note"');
    expect(html).not.toContain("<aside");
  });

  it("uses strong tone tokens on all callout variants for 4.5:1 contrast", () => {
    const expected: ReadonlyArray<readonly ["note" | "tip" | "important" | "warning", string]> = [
      ["note", "text-info-strong"],
      ["tip", "text-success-strong"],
      ["important", "text-accent-strong"],
      ["warning", "text-warning-strong"],
    ];
    for (const [type, tokenClass] of expected) {
      const html = renderToStaticMarkup(<Callout type={type}>Body</Callout>);
      expect(html, `${type} callout`).toContain(tokenClass);
    }
  });
});

describe("Tabs and TextLink contrast floors", () => {
  it("renders inactive tab badges with at least /75 contrast", () => {
    const html = renderToStaticMarkup(
      <Tabs
        id="stage-tabs"
        mode="tabs"
        ariaLabel="Stages"
        active="find"
        tabs={[
          { id: "find", label: "Find", badge: "12" },
          { id: "read", label: "Read", badge: "24" },
        ]}
      />,
    );
    expect(html).toContain("bg-base-content/10 text-base-content/75");
    expect(html).not.toContain("bg-base-content/10 text-base-content/50");
  });

  it("renders muted TextLink at /65 contrast instead of /60", () => {
    const html = renderToStaticMarkup(
      <TextLink href="/en/methodology" variant="muted">
        Methodology
      </TextLink>,
    );
    expect(html).toContain("text-base-content/65");
    expect(html).not.toContain("text-base-content/60");
  });
});

describe("CodeBlock keyboard scrolling and overflow cue", () => {
  it("makes horizontally scrollable code blocks focusable with the unified inset focus ring", () => {
    const html = renderToStaticMarkup(
      <CodeBlock code={"<url><loc>https://example.com/sitemap.xml</loc></url>"} language="html" />,
    );
    expect(html).toContain('class="code-block-body relative"');
    expect(html).toMatch(/<pre\b[^>]*tabindex="0"[^>]*>/);
    expect(html).toContain("focus-visible:outline-focus-ring");
  });

  it("omits tabindex on wrapped code blocks that do not scroll horizontally", () => {
    const html = renderToStaticMarkup(<CodeBlock code="# llms.txt" language="plain" wrap />);
    expect(html).not.toMatch(/<pre\b[^>]*tabindex="0"/);
  });
});

describe("Heading outline and pagination accessibility", () => {
  it("renders Footer group titles as h2 instead of h4", () => {
    const html = renderToStaticMarkup(<Footer locale="en" year={2026} />);
    expect(html).toContain("<h2 ");
    expect(html).not.toContain("<h4");
  });

  it("lets RankingRow render h2 headings on the rankings page while defaulting to h3", () => {
    const defaultHtml = renderToStaticMarkup(
      <RankingRow rank={1} domain="stripe.com" score={95} grade="A" href="/en/scan/stripe.com" />,
    );
    expect(defaultHtml).toContain("<h3 ");
    const h2Html = renderToStaticMarkup(
      <RankingRow
        rank={1}
        domain="stripe.com"
        score={95}
        grade="A"
        headingLevel="h2"
        href="/en/scan/stripe.com"
      />,
    );
    expect(h2Html).toContain("<h2 ");
    expect(h2Html).not.toContain("<h3");
  });

  it("renders disabled Pagination arrows as disabled buttons with visible muted contrast", () => {
    const html = renderToStaticMarkup(<Pagination page={1} totalPages={5} baseUrl="/en/blog" />);
    expect(html).toMatch(/<button\b[^>]*disabled=""[^>]*aria-label="Previous page"/);
    expect(html).not.toMatch(/<span\b[^>]*aria-label="Previous page"/);
    expect(html).not.toContain("text-base-content/15");
    expect(html).toContain("text-base-content/40");
  });
});

describe("MobileMenu layout at 390x844", () => {
  it("keeps the scrollable nav shrinkable with min-h-0, compact rows, and a bordered settings bar", () => {
    const html = renderToStaticMarkup(<AppNav locale="en" currentPath="/rankings" />);
    expect(html).toContain("min-h-0 flex-1 overflow-y-auto");
    expect(html).toContain("border-t border-base-content/10");
    expect(html).toMatch(/class="[^"]*mobile-menu-link[^"]*min-h-11[^"]*"/);
  });
});
