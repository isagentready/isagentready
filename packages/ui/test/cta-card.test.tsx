import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { CtaCard } from "../src/features/cta-card.tsx";

const props = {
  badgeIcon: "ph-scan-duotone",
  badgeText: "Full scan",
  title: "See the full AI readiness picture",
  description: "The full scan runs every check.",
  action: <a href="/en/">Scan a website</a>,
} as const;

describe("CtaCard layouts", () => {
  it("renders the split layout with the badge by default", () => {
    const html = renderToStaticMarkup(<CtaCard {...props} />);
    expect(html).toContain('data-layout="split"');
    expect(html).toContain("Full scan");
    expect(html).toContain("md:grid-cols-5");
  });

  it("renders the inline layout as one row without the badge and the large surface", () => {
    const html = renderToStaticMarkup(<CtaCard {...props} layout="inline" headingLevel="h2" />);
    expect(html).toContain('data-layout="inline"');
    expect(html).not.toContain("Full scan");
    expect(html).not.toContain("md:grid-cols-5");
    expect(html).toMatch(/<h2 class="[^"]*text-editorial-heading/);
    expect(html).toContain("The full scan runs every check.");
    expect(html).toContain('href="/en/"');
  });
});
