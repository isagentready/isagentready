import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { Callout } from "../src/atoms/callout.tsx";
import { CodeBlock } from "../src/atoms/code-block.tsx";
import { Pagination } from "../src/atoms/pagination.tsx";
import { ScanProgress } from "../src/atoms/scan-progress.tsx";
import { Tabs } from "../src/atoms/tabs.tsx";
import { TextLink } from "../src/atoms/text-link.tsx";
import { FileUpload } from "../src/forms/file-upload.tsx";
import { FormInput } from "../src/forms/form-input.tsx";
import { FormSelect } from "../src/forms/form-select.tsx";
import { FormTextarea } from "../src/forms/form-textarea.tsx";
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
      <RankingRow
        rank={1}
        domain="stripe.com"
        score={95}
        grade="A"
        band="green"
        href="/en/scan/stripe.com"
      />,
    );
    expect(defaultHtml).toContain("<h3 ");
    const h2Html = renderToStaticMarkup(
      <RankingRow
        rank={1}
        domain="stripe.com"
        score={95}
        grade="A"
        band="green"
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

describe("the score chip of the scan breadcrumb", () => {
  const nav = (props: Partial<ComponentProps<typeof AppNav>>): string =>
    renderToStaticMarkup(
      <AppNav locale="en" currentPath="/scan/example.org" navScanDomain="example.org" {...props} />,
    );

  it("names a completed scan without a score in words", () => {
    const html = nav({ navScanStatus: "complete" });
    expect(html).toContain('<span class="sr-only">Not measured, no score</span>');
    expect(html).toContain('<span aria-hidden="true">N/M</span>');
  });

  it("shows no chip for a scan that runs", () => {
    expect(nav({ navScanStatus: "scanning" })).not.toContain("N/M");
  });
});

describe("form helper text contrast", () => {
  // axe measured 3.36:1 for `text-base-content/50` on the light page background (`#audit_url-helper`).
  const helperClass = (html: string, id: string): string | undefined =>
    new RegExp(`<p id="${id}-helper" class="([^"]*)"`).exec(html)?.[1];

  it("renders the helper text of each field at /80 of the text color", () => {
    const fields: ReadonlyArray<readonly [string, string]> = [
      ["input", renderToStaticMarkup(<FormInput id="input" name="input" helperText="Help" />)],
      [
        "select",
        renderToStaticMarkup(
          <FormSelect id="select" name="select" helperText="Help" options={[["One", "1"]]} />,
        ),
      ],
      [
        "textarea",
        renderToStaticMarkup(<FormTextarea id="textarea" name="textarea" helperText="Help" />),
      ],
      ["upload", renderToStaticMarkup(<FileUpload id="upload" label="File" helperText="Help" />)],
    ];
    for (const [id, html] of fields) {
      expect(helperClass(html, id), id).toContain("text-base-content/80");
    }
  });
});

describe("scan progress step icons", () => {
  it("shows the status icon for a done or failed step and the category icon for the others", () => {
    const html = renderToStaticMarkup(
      <ScanProgress
        id="scan-progress-icons"
        steps={[
          { label: "Access and discovery", status: "done", icon: "ph-magnifying-glass-duotone" },
          { label: "Readable content", status: "error", icon: "ph-tree-structure-duotone" },
          { label: "Interaction", status: "active", icon: "ph-cursor-click-duotone" },
          { label: "Agent interfaces", status: "pending", icon: "ph-plugs-connected-duotone" },
        ]}
      />,
    );
    expect(html).toContain("ph-check-bold");
    expect(html).toContain("ph-x-bold");
    expect(html).not.toContain("ph-magnifying-glass-duotone");
    expect(html).not.toContain("ph-tree-structure-duotone");
    expect(html).toContain("ph-cursor-click-duotone");
    expect(html).toContain("ph-plugs-connected-duotone");
  });
});

describe("scan progress step status", () => {
  it("gives each step a status text for assistive technology", () => {
    const html = renderToStaticMarkup(
      <ScanProgress
        id="scan-progress-status"
        steps={[
          { label: "Access and discovery", status: "done" },
          { label: "Readable content", status: "error" },
          { label: "Interaction", status: "active" },
          { label: "Agent interfaces", status: "pending" },
          { label: "Training", status: "skip" },
        ]}
      />,
    );
    const items = html.split('role="listitem"').slice(1);
    const statusTexts = items.map(
      (item) => /<span class="sr-only">([^<]*)<\/span>/.exec(item)?.[1],
    );
    expect(statusTexts).toEqual([", Done", ", Failed", ", Running", ", Waiting", ", Skipped"]);
    expect(items[2]).toContain('aria-current="step"');
    expect(items.filter((item) => item.includes("aria-current"))).toHaveLength(1);
  });
});

describe("scan progress current step", () => {
  it("marks only the first running step as the current step", () => {
    const html = renderToStaticMarkup(
      <ScanProgress
        id="scan-progress-two-active"
        steps={[
          { label: "AI Search Signals", status: "active" },
          { label: "Agent Protocols", status: "active" },
        ]}
      />,
    );
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
  });
});
