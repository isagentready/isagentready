import { describe, expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ReferenceList } from "../src/features/references.tsx";

describe("ReferenceList", () => {
  it("links only http and https sources, and shows another source as text", () => {
    const html = renderToStaticMarkup(
      <ReferenceList
        references={[
          { title: "Spec", url: "https://example.org/spec" },
          { title: "<b>x</b>", url: "javascript:alert(1)" },
          { title: "Data", url: "data:text/html,x" },
          { title: "Broken", url: "not a url" },
        ]}
      />,
    );
    expect(html).toContain('href="https://example.org/spec"');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:text");
    expect(html).not.toContain('href="#"');
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html.match(/data-reference-unlinked/g)).toHaveLength(3);
  });

  it("gives each source link a target of at least 24 pixels high (WCAG 2.5.8)", () => {
    // Lighthouse `target-size` failed for the source links of the scan page on 2026-12-04: the
    // links of 16 pixels stood 2 pixels apart. `min-h-6` is 24 pixels.
    const html = renderToStaticMarkup(
      <ReferenceList
        references={[
          { title: "One", url: "https://example.org/one" },
          { title: "Two", url: "https://example.org/two" },
        ]}
      />,
    );
    const links = html.match(/<a [^>]*class="([^"]*)"/g) ?? [];
    expect(links).toHaveLength(2);
    for (const link of links) {
      // `truncate` needs a block box: in a flex box `text-overflow` gives no ellipsis.
      expect(link).toMatch(/\bmin-h-6\b/);
      expect(link).toMatch(/\bblock\b/);
      expect(link).not.toMatch(/\b(inline-)?flex\b/);
    }
  });

  it("links internal paths in the same tab without an external-link icon, and rejects cross-origin relative URLs", () => {
    const html = renderToStaticMarkup(
      <ReferenceList
        references={[
          { title: "Checkpoint", url: "/en/methodology/checkpoints/ia.robots-txt" },
          { title: "Protocol relative", url: "//evil.example/path" },
          { title: "Backslash bypass", url: "/\\evil.example/path" },
          { title: "Tab bypass", url: "/\t/evil.example/path" },
          { title: "External", url: "https://example.org/spec" },
        ]}
      />,
    );
    expect(html).toContain('href="/en/methodology/checkpoints/ia.robots-txt"');
    expect(html).toMatch(
      /ph-book-open[\s\S]*?<a href="\/en\/methodology\/checkpoints\/ia\.robots-txt" class="/,
    );
    expect(html).not.toContain('href="//evil.example/path"');
    expect(html).not.toContain("evil.example");
    expect(html.match(/data-reference-unlinked/g)).toHaveLength(3);
    expect(html).toContain('href="https://example.org/spec" target="_blank"');
  });
});
