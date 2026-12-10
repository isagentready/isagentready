// @vitest-environment happy-dom
import { getLocale, overwriteGetLocale } from "@isagentready/i18n";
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
import { emptyFields, type ToolView } from "../src/pages/tools/view.ts";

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

// The resolver at load time. A test that overwrites the locale gets it back after the test.
const defaultGetLocale = getLocale;

afterEach(() => {
  overwriteGetLocale(defaultGetLocale);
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

describe("robots.txt result order", () => {
  const target = {
    url: "https://example.com/",
    origin: "https://example.com",
    host: "example.com",
    domain: "example.com",
    path: null,
  };
  const verdicts = [
    { agent: "GPTBot", access: "allow", group: "*", rule: null },
    { agent: "ClaudeBot", access: "allow", group: "*", rule: null },
    { agent: "PerplexityBot", access: "allow", group: "*", rule: null },
    {
      agent: "Bytespider",
      access: "disallow",
      group: "Bytespider",
      rule: { directive: "disallow", pattern: "/" },
    },
    { agent: "CCBot", access: "allow", group: "CCBot", rule: { directive: "allow", pattern: "/" } },
  ] as const;

  const rowsOf = (html: string): ReadonlyArray<string> => {
    const container = document.createElement("div");
    container.innerHTML = html;
    return [...container.querySelectorAll("#robots-verdicts tr")].map(
      (row) => row.textContent ?? "",
    );
  };

  it("lists the blocked crawlers first and groups the allowed crawlers with the same rule", () => {
    const html = renderToStaticMarkup(
      <RobotsResult result={{ target, found: true, path: "/", verdicts: [...verdicts] }} />,
    );
    const rows = rowsOf(html);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Bytespider");
    expect(rows[1]).toContain("3 crawlers");
    expect(rows[1]).toContain("GPTBot, ClaudeBot, PerplexityBot");
    expect(rows[2]).toContain("CCBot");
    // One rule cell for the three grouped crawlers. The phone copy in the crawler cell repeats it.
    const container = document.createElement("div");
    container.innerHTML = html;
    const ruleCells = [...container.querySelectorAll("#robots-verdicts td:last-child")];
    expect(ruleCells.filter((cell) => cell.textContent === "No matching rule")).toHaveLength(1);
  });

  it("names the crawler count in Dutch", () => {
    const html = renderToStaticMarkup(
      <RobotsResult
        locale="nl"
        result={{ target, found: true, path: "/", verdicts: [...verdicts] }}
      />,
    );
    expect(rowsOf(html)[1]).toContain("3 crawlers");
  });

  it("keeps two columns on a phone and shows the group and the rule below the crawler", () => {
    overwriteGetLocale(() => "nl");
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      <RobotsResult
        locale="nl"
        result={{ target, found: true, path: "/", verdicts: [...verdicts] }}
      />,
    );
    const phoneHidden = (cell: Element): boolean =>
      cell.classList.contains("hidden") && cell.classList.contains("sm:table-cell");
    const visibleHeaders = [...container.querySelectorAll("thead th")]
      .filter((cell) => !phoneHidden(cell))
      .map((cell) => cell.textContent);
    expect(visibleHeaders).toEqual(["Crawler", "Toegang"]);
    const firstRow = container.querySelector("#robots-verdicts tr");
    const cells = [...(firstRow?.querySelectorAll("td") ?? [])].filter(
      (cell) => !phoneHidden(cell),
    );
    expect(cells).toHaveLength(2);
    expect(cells[1]?.textContent).toContain("Geblokkeerd");
    const stacked = cells[0]?.querySelector(".sm\\:hidden");
    expect(stacked?.textContent).toContain("Eigen groep (Bytespider)");
    expect(stacked?.textContent).toContain("Beslissende regel");
    expect(stacked?.textContent).toContain("Disallow: /");
  });
});

describe("robots.txt result scroll", () => {
  const result = {
    target: null,
    found: true,
    path: "/",
    verdicts: [
      {
        agent: "Bytespider",
        access: "disallow",
        group: "Bytespider",
        rule: { directive: "disallow", pattern: "/" },
      },
    ],
  } as const;

  const renderWithRowBottom = async (bottom: number): Promise<ReturnType<typeof vi.fn>> => {
    const scroll = vi.fn();
    // As at 1440 x 900: the result section starts in view, its first row may not.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 590, width: 100, height: 400 }),
    );
    vi.spyOn(HTMLTableRowElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: bottom - 40, width: 100, height: 40 }),
    );
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(scroll);
    vi.stubGlobal("innerHeight", 900);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<RobotsResult reveal result={{ ...result, verdicts: [...result.verdicts] }} />);
    });
    await act(async () => {
      root.unmount();
    });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    return scroll;
  };

  it("moves a new result into view when its first row is cut off by the bottom edge", async () => {
    expect(await renderWithRowBottom(900 + 17)).toHaveBeenCalledOnce();
  });

  it("keeps the page still when the first row is fully in view", async () => {
    expect(await renderWithRowBottom(600)).not.toHaveBeenCalled();
  });
});

describe("robots.txt result after a submit", () => {
  const target = {
    url: "https://example.com/",
    origin: "https://example.com",
    host: "example.com",
    domain: "example.com",
    path: null,
  };
  const completed: ToolView = {
    kind: "robots",
    input: { action: "fetch", url: "example.com", path: "/", body: "" },
    reply: {
      _tag: "Completed",
      result: {
        target,
        found: true,
        path: "/",
        verdicts: [
          {
            agent: "Bytespider",
            access: "disallow",
            group: "Bytespider",
            rule: { directive: "disallow", pattern: "/" },
          },
        ],
      },
    },
  };

  /** As on a phone: the first row of a result is below the bottom edge. */
  const rowBelowTheFold = (): ReturnType<typeof vi.fn> => {
    const scroll = vi.fn();
    vi.spyOn(HTMLTableRowElement.prototype, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 1400, width: 100, height: 40 }),
    );
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(scroll);
    vi.stubGlobal("innerHeight", 844);
    return scroll;
  };

  const submitFetch = async (host: HTMLElement): Promise<void> => {
    const url = host.querySelector<HTMLInputElement>("#fetch_url");
    if (url !== null) {
      url.value = "example.org";
    }
    host.querySelector<HTMLButtonElement>("#robots-fetch-form button[type=submit]")?.focus();
    await act(async () => {
      host.querySelector<HTMLFormElement>("#robots-fetch-form")?.requestSubmit();
    });
    // `restoreFocus` runs in the next animation frame.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps the page still when a refused submit keeps the earlier result", async () => {
    const scroll = rowBelowTheFold();
    mockRunTool.mockResolvedValue({
      ...completed,
      input: { action: "fetch", url: "example.org", path: "/", body: "" },
      reply: { _tag: "Failed", failure: { _tag: "ToolRateLimited", retryAfterSeconds: 60 } },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<RobotsPage locale="en" checkpointCount={74} initial={completed} />);
    });
    scroll.mockClear();
    await submitFetch(host);
    expect(host.querySelector("#robots-verdicts")).not.toBeNull();
    expect(scroll).not.toHaveBeenCalled();
    await act(async () => {
      root.unmount();
    });
  });

  it("leaves the page and the focus alone when the visitor moved to another field during the request", async () => {
    const scroll = rowBelowTheFold();
    let answer: (view: ToolView) => void = () => undefined;
    mockRunTool.mockReturnValue(
      new Promise<ToolView>((resolve) => {
        answer = resolve;
      }),
    );
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<RobotsPage locale="en" checkpointCount={74} initial={null} />);
    });
    const url = host.querySelector<HTMLInputElement>("#fetch_url");
    if (url !== null) {
      url.value = "github.com";
    }
    await act(async () => {
      host.querySelector<HTMLFormElement>("#robots-fetch-form")?.requestSubmit();
    });
    // The visitor goes back to the field to type the next domain.
    url?.focus();
    await act(async () => {
      answer(completed);
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(host.querySelector("#robots-verdicts")).not.toBeNull();
    expect(scroll).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(url);
    await act(async () => {
      root.unmount();
    });
  });

  it("moves the focus to the result heading when a new result scrolls into view", async () => {
    const scroll = rowBelowTheFold();
    mockRunTool.mockResolvedValue(completed);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<RobotsPage locale="en" checkpointCount={74} initial={null} />);
    });
    await submitFetch(host);
    expect(scroll).toHaveBeenCalledOnce();
    expect(document.activeElement?.id).toBe("robots-result-heading");
    await act(async () => {
      root.unmount();
    });
  });
});

describe("full scan card on a tool page", () => {
  it("names the domain of the kept structured data result after a refused fetch", async () => {
    const kept: ToolView = {
      kind: "structured-data",
      input: { action: "fetch", url: "www.example.com", body: "" },
      reply: {
        _tag: "Completed",
        result: {
          url: "https://www.example.com/",
          report: { blocks: [], types: [], issueCount: 0 },
        },
      },
    };
    mockRunTool.mockResolvedValue({
      kind: "structured-data",
      input: { action: "fetch", url: "example.org", body: "" },
      reply: { _tag: "Failed", failure: { _tag: "ToolRateLimited", retryAfterSeconds: 60 } },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<StructuredDataPage locale="en" checkpointCount={74} initial={kept} />);
    });
    const url = host.querySelector<HTMLInputElement>("#fetch_url");
    if (url !== null) {
      url.value = "example.org";
    }
    await act(async () => {
      host.querySelector<HTMLFormElement>("#schema-fetch-form")?.requestSubmit();
    });
    // The page handled the refused submit: the rate limit shows below the form.
    expect(host.querySelector("#schema-form-error")?.textContent).toMatch(/\S/);
    expect(host.querySelector("#schema-source")?.textContent).toContain("www.example.com");
    const card = host.querySelector("#schema-scan-cta");
    expect(card?.querySelector<HTMLInputElement>("input[name='scan[url]']")?.value).toBe(
      "example.com",
    );
    expect(card?.textContent).toContain("example.com");
    expect(card?.textContent).not.toContain("example.org");
    await act(async () => {
      root.unmount();
    });
  });

  it("names the final domain of a structured data fetch after a cross-domain redirect", async () => {
    const redirected: ToolView = {
      kind: "structured-data",
      input: { action: "fetch", url: "example.com", body: "" },
      reply: {
        _tag: "Completed",
        result: {
          url: "https://www.example.org/product",
          report: { blocks: [], types: [], issueCount: 0 },
        },
      },
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<StructuredDataPage locale="en" checkpointCount={74} initial={redirected} />);
    });
    expect(host.querySelector("#schema-source")?.textContent).toContain("www.example.org/product");
    const card = host.querySelector("#schema-scan-cta");
    expect(card?.querySelector<HTMLInputElement>("input[name='scan[url]']")?.value).toBe(
      "example.org",
    );
    expect(card?.textContent).not.toContain("example.com");
    await act(async () => {
      root.unmount();
    });
  });

  it("names the final domain of an llms.txt draft after a cross-domain redirect", async () => {
    const redirected: ToolView = {
      kind: "llms",
      input: { url: "example.com", fields: emptyFields },
      reply: {
        _tag: "Completed",
        result: {
          baseUrl: "https://www.example.org",
          fields: { name: "Example", summary: "", details: "", sections: "" },
          sitemapUrl: null,
          linkCount: 0,
          existing: null,
        },
      },
      output: "# Example\n",
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<LlmsPage locale="en" checkpointCount={74} initial={redirected} />);
    });
    expect(host.querySelector("#llms-source")?.textContent).toContain("www.example.org");
    const card = host.querySelector("#llms-scan-cta");
    expect(card?.querySelector<HTMLInputElement>("input[name='scan[url]']")?.value).toBe(
      "example.org",
    );
    expect(card?.textContent).not.toContain("example.com");
    await act(async () => {
      root.unmount();
    });
  });

  it.each([
    ["structured data", "https://[2606:4700:4700::1111]/product"],
    ["llms.txt", "https://2606:4700:4700::1111"],
  ])(
    "keeps the submitted domain when the %s fetch ends on an IPv6 address",
    async (tool, finalUrl) => {
      const view: ToolView =
        tool === "llms.txt"
          ? {
              kind: "llms",
              input: { url: "example.com", fields: emptyFields },
              reply: {
                _tag: "Completed",
                result: {
                  baseUrl: finalUrl,
                  fields: { name: "Example", summary: "", details: "", sections: "" },
                  sitemapUrl: null,
                  linkCount: 0,
                  existing: null,
                },
              },
              output: "# Example\n",
            }
          : {
              kind: "structured-data",
              input: { action: "fetch", url: "example.com", body: "" },
              reply: {
                _tag: "Completed",
                result: { url: finalUrl, report: { blocks: [], types: [], issueCount: 0 } },
              },
            };
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      await act(async () => {
        root.render(
          tool === "llms.txt" ? (
            <LlmsPage locale="en" checkpointCount={74} initial={view} />
          ) : (
            <StructuredDataPage locale="en" checkpointCount={74} initial={view} />
          ),
        );
      });
      const card = host.querySelector(tool === "llms.txt" ? "#llms-scan-cta" : "#schema-scan-cta");
      expect(card?.querySelector<HTMLInputElement>("input[name='scan[url]']")?.value).toBe(
        "example.com",
      );
      await act(async () => {
        root.unmount();
      });
    },
  );

  it("names the domain that the scan API scans after the robots.txt fetch", () => {
    const view: ToolView = {
      kind: "robots",
      input: { action: "fetch", url: "www.www.example.org", path: "/", body: "" },
      reply: {
        _tag: "Completed",
        result: {
          target: {
            url: "https://www.www.example.org/",
            origin: "https://www.www.example.org",
            host: "www.www.example.org",
            domain: "www.example.org",
            path: null,
          },
          found: true,
          path: "/",
          verdicts: [],
        },
      },
    };
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      <RobotsPage locale="en" checkpointCount={74} initial={view} />,
    );
    expect(
      container.querySelector<HTMLInputElement>("#robots-scan-cta input[name='scan[url]']")?.value,
    ).toBe("example.org");
  });

  it("reads the submitted spelling for the robots.txt scan domain, as the scan API does", () => {
    const view: ToolView = {
      kind: "robots",
      input: { action: "fetch", url: "WWW.WWW.ΟΣ-1.gr", path: "/", body: "" },
      reply: {
        _tag: "Completed",
        result: {
          target: {
            url: "https://www.www.οσ-1.gr/",
            origin: "https://www.www.οσ-1.gr",
            host: "www.www.οσ-1.gr",
            domain: "www.οσ-1.gr",
            path: null,
          },
          found: true,
          path: "/",
          verdicts: [],
        },
      },
    };
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      <RobotsPage locale="en" checkpointCount={74} initial={view} />,
    );
    expect(
      container.querySelector<HTMLInputElement>("#robots-scan-cta input[name='scan[url]']")?.value,
    ).toBe("οσ-1.gr");
  });

  it("stays small before a result and shows the full card for a domain result", async () => {
    const before = renderToStaticMarkup(
      <RobotsPage locale="en" checkpointCount={74} initial={null} />,
    );
    const container = document.createElement("div");
    container.innerHTML = before;
    const card = container.querySelector("#robots-scan-cta");
    expect(card?.getAttribute("data-layout")).toBe("inline");
    // Before a result, the tool action is the only filled primary button of the page.
    expect(container.querySelector("#robots-fetch-form button[type=submit]")?.className).toContain(
      "btn-primary",
    );
    expect(card?.querySelector(".btn-primary")).toBeNull();
    expect(container.querySelectorAll(".btn-primary")).toHaveLength(1);

    mockRunTool.mockResolvedValue({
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
          verdicts: [{ agent: "GPTBot", access: "allow", group: "*", rule: null }],
        },
      },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<RobotsPage locale="en" checkpointCount={74} initial={null} />);
    });
    const form = host.querySelector<HTMLFormElement>("#robots-fetch-form");
    const url = host.querySelector<HTMLInputElement>("#fetch_url");
    if (url !== null) {
      url.value = "example.com";
    }
    await act(async () => {
      form?.requestSubmit();
    });
    expect(host.querySelector("#robots-scan-cta")?.getAttribute("data-layout")).toBe("split");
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
