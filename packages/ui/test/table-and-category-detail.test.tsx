import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { Table } from "../src/core/table.tsx";
import { CategoryDetailCard } from "../src/features/category-detail-card.tsx";

describe("Table", () => {
  it("renders headers, rows, row ids, and actions", () => {
    const rows = [
      { id: "r1", domain: "example.com", score: 88 },
      { id: "r2", domain: "sample.org", score: 72 },
    ];
    const html = renderToStaticMarkup(
      <Table
        id="sites-table"
        rows={rows}
        rowId={(row) => row.id}
        columns={[
          { label: "Domain", render: (row) => row.domain },
          { label: "Score", render: (row) => String(row.score), className: "text-right" },
        ]}
        actions={[(row) => <a href={`/en/scan/${row.domain}`}>View</a>]}
      />,
    );
    expect(html).toContain('id="sites-table"');
    expect(html).toContain('id="r1"');
    expect(html).toContain("example.com");
    expect(html).toContain("sr-only");
    expect(html).toContain('href="/en/scan/example.com"');
  });
});

describe("CategoryDetailCard", () => {
  it("renders category weight, title, description, and checkpoint items", () => {
    const html = renderToStaticMarkup(
      <CategoryDetailCard
        category="protocols"
        weight="15%"
        title="Agent Interfaces"
        description="Machine-readable interfaces advertised by the site."
        checkpoints={["MCP server card", "OpenAPI"]}
        heading="md"
      />,
    );
    expect(html).toContain("15%");
    expect(html).toContain("Agent Interfaces");
    expect(html).toContain("MCP server card");
    expect(html).toContain("text-xl");
    expect(html).toContain("!text-white");
  });
});
