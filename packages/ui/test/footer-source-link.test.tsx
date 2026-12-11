import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { Footer } from "../src/layout/footer.tsx";

const repository = "https://github.com/isagentready/isagentready";

const resourcesGroup = (html: string): string => {
  const start = html.indexOf('data-footer-navigation="resources"');
  const end = html.indexOf('data-footer-navigation="legal"');
  expect(start, "resources group").toBeGreaterThan(-1);
  expect(end, "legal group").toBeGreaterThan(start);
  return html.slice(start, end);
};

describe("Footer source code link", () => {
  it("links to the public repository in the resources group", () => {
    const html = resourcesGroup(renderToStaticMarkup(<Footer locale="en" year={2026} />));
    expect(html).toMatch(
      new RegExp(`<a href="${repository}"[^>]*rel="noopener noreferrer"[^>]*>.*Source code`),
    );
  });
});
