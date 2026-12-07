// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { LlmsOutput, LlmsPage } from "../src/pages/tools/llms-page.tsx";
import { RobotsPage, RobotsResult } from "../src/pages/tools/robots-page.tsx";
import {
  StructuredDataPage,
  StructuredDataResult,
} from "../src/pages/tools/structured-data-page.tsx";
import type { ToolView } from "../src/pages/tools/view.ts";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const mockRunTool = vi.fn<() => Promise<ToolView>>();
const mockRenderLlmsText = vi.fn<() => Promise<string | null>>();

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => () => Promise.resolve(),
}));

vi.mock("../src/pages/tools/run-tool.ts", () => ({
  runTool: () => mockRunTool(),
  renderLlmsText: () => mockRenderLlmsText(),
}));

afterEach(() => {
  mockRunTool.mockReset();
  mockRenderLlmsText.mockReset();
  document.body.replaceChildren();
});

describe("tool mode tabs on narrow viewports", () => {
  it("wraps the robots.txt mode toggle so long labels do not clip on phones", () => {
    const html = renderToStaticMarkup(
      <RobotsPage locale="nl" checkpointCount={74} initial={null} />,
    );
    const container = document.createElement("div");
    container.innerHTML = html;
    const tabs = container.querySelector("#robots-mode-tabs");
    expect(tabs?.className).toContain("flex-wrap");
    expect(tabs?.className).toContain("sm:flex-nowrap");
  });

  it("wraps the structured data mode toggle so long labels do not clip on phones", () => {
    const html = renderToStaticMarkup(
      <StructuredDataPage locale="nl" checkpointCount={74} initial={null} />,
    );
    const container = document.createElement("div");
    container.innerHTML = html;
    const tabs = container.querySelector("#schema-mode-tabs");
    expect(tabs?.className).toContain("flex-wrap");
    expect(tabs?.className).toContain("sm:flex-nowrap");
  });
});

describe("in-flight tool requests when switching modes", () => {
  it("clears loading on mode switch and ignores a stale response from the previous mode", async () => {
    let resolveRun: ((value: ToolView) => void) | undefined;
    mockRunTool.mockImplementation(
      () =>
        new Promise<ToolView>((resolve) => {
          resolveRun = resolve;
        }),
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<RobotsPage locale="en" checkpointCount={74} initial={null} />);
    });

    const fetchForm = container.querySelector<HTMLFormElement>("#robots-fetch-form");
    expect(fetchForm).not.toBeNull();

    await act(async () => {
      fetchForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    const pasteTab = container.querySelector<HTMLButtonElement>(
      '#robots-mode-tabs [data-value="paste"]',
    );
    expect(pasteTab).not.toBeNull();

    await act(async () => {
      pasteTab?.click();
    });

    const pasteSubmit = container.querySelector<HTMLButtonElement>(
      '#robots-paste-form button[type="submit"]',
    );
    expect(pasteSubmit?.disabled).toBe(false);

    await act(async () => {
      resolveRun?.({
        kind: "robots",
        input: { action: "fetch", url: "example.com", path: "/", body: "" },
        reply: {
          _tag: "Completed",
          result: {
            target: {
              url: "https://example.com/",
              origin: "https://example.com",
              host: "example.com",
              domain: "example.com",
              path: null,
            },
            found: true,
            path: "/",
            verdicts: [],
          },
        },
      });
    });

    expect(container.querySelector("#robots-result")).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });
});

describe("free tools interactive UX upgrades", () => {
  it("filters robots.txt verdicts by allowed and blocked status", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <RobotsResult
          result={{
            target: {
              url: "https://example.com/",
              origin: "https://example.com",
              host: "example.com",
              domain: "example.com",
              path: null,
            },
            found: true,
            path: "/",
            verdicts: [
              { agent: "GPTBot", access: "allow", group: "*", rule: null },
              {
                agent: "ClaudeBot",
                access: "disallow",
                group: "ClaudeBot",
                rule: { directive: "disallow", pattern: "/" },
              },
            ],
          }}
        />,
      );
    });

    const blockedBtn = container.querySelector<HTMLButtonElement>(
      '[data-verdict-filter="disallow"]',
    );
    expect(blockedBtn).not.toBeNull();
    expect(container.querySelector("#robots-verdict-GPTBot")).not.toBeNull();
    expect(container.querySelector("#robots-verdict-ClaudeBot")).not.toBeNull();

    await act(async () => {
      blockedBtn?.click();
    });

    expect(container.querySelector("#robots-verdict-GPTBot")).toBeNull();
    expect(container.querySelector("#robots-verdict-ClaudeBot")).not.toBeNull();
    expect(container.innerHTML).not.toContain("opacity-75");

    await act(async () => {
      root.unmount();
    });
  });

  it("fills robots.txt paste form when clicking a sample preset", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<RobotsPage locale="en" checkpointCount={74} initial={null} />);
    });

    const pasteTab = container.querySelector<HTMLButtonElement>(
      '#robots-mode-tabs [data-value="paste"]',
    );
    await act(async () => {
      pasteTab?.click();
    });

    const sampleBtn = container.querySelector<HTMLButtonElement>("[data-robots-sample]");
    expect(sampleBtn).not.toBeNull();

    await act(async () => {
      sampleBtn?.click();
    });

    const textarea = container.querySelector<HTMLTextAreaElement>("#paste_body");
    expect(textarea?.value).toContain("User-agent:");

    await act(async () => {
      root.unmount();
    });
  });

  it("shows an issue count badge for valid JSON-LD blocks with missing properties and supports paste samples", async () => {
    const html = renderToStaticMarkup(
      <StructuredDataResult
        check={{
          url: null,
          report: {
            types: ["Organization"],
            issueCount: 2,
            blocks: [
              {
                index: 1,
                status: "ok",
                error: null,
                duplicateTypes: [],
                entities: [
                  {
                    types: ["Organization"],
                    id: null,
                    missing: [
                      ["Organization", ["name"]],
                      ["Organization", ["url"]],
                    ],
                    empty: [],
                  },
                ],
              },
            ],
          },
        }}
      />,
    );
    const parsed = document.createElement("div");
    parsed.innerHTML = html;
    const block1 = parsed.querySelector("#schema-block-1");
    expect(block1?.textContent).toContain("2 issues");
    expect(block1?.innerHTML).toContain("ph-warning-bold");

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<StructuredDataPage locale="en" checkpointCount={74} initial={null} />);
    });

    const pasteTab = container.querySelector<HTMLButtonElement>(
      '#schema-mode-tabs [data-value="paste"]',
    );
    await act(async () => {
      pasteTab?.click();
    });

    const sampleBtn = container.querySelector<HTMLButtonElement>("[data-schema-sample]");
    expect(sampleBtn).not.toBeNull();

    await act(async () => {
      sampleBtn?.click();
    });

    const textarea = container.querySelector<HTMLTextAreaElement>("#paste_body");
    expect(textarea?.value).toContain("application/ld+json");

    await act(async () => {
      root.unmount();
    });
  });

  it("renders sticky llms.txt output stats and an example fill action in the empty state", async () => {
    const outputHtml = renderToStaticMarkup(
      <LlmsOutput
        output={"# Example\n\n> Summary\n\n## Docs\n- [Guide](https://example.com/guide)\n"}
        host="example.com"
      />,
    );
    expect(outputHtml).toContain("lg:sticky");
    expect(outputHtml).toContain("data-llms-stats");
    expect(outputHtml).toContain("whitespace-pre-wrap");
    expect(outputHtml).toContain("break-words");

    mockRenderLlmsText.mockResolvedValue(
      "# Acme Docs\n\n> Developer platform.\n\n## Documentation\n- [Quickstart](https://acme.example/docs): Start in 5 minutes\n",
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<LlmsPage locale="en" checkpointCount={74} initial={null} />);
    });

    const fillBtn = container.querySelector<HTMLButtonElement>("[data-llms-example]");
    expect(fillBtn).not.toBeNull();

    await act(async () => {
      fillBtn?.click();
    });

    const nameInput = container.querySelector<HTMLInputElement>("#llms_name");
    expect(nameInput?.value.length).toBeGreaterThan(0);

    await act(async () => {
      root.unmount();
    });
  });

  it("renders the empty llms.txt preview at /65 contrast instead of /50", () => {
    const html = renderToStaticMarkup(<LlmsOutput output={null} host={null} locale="en" />);
    const container = document.createElement("div");
    container.innerHTML = html;
    const pre = container.querySelector("pre");
    expect(pre?.className).toContain("text-base-content/65");
    expect(pre?.className).not.toContain("text-base-content/50");
  });
});
