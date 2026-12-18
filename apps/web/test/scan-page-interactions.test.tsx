// @vitest-environment happy-dom
/**
 * Browser interactions on the scan page: inline rescan notice dismissal,
 * repeat rescan notice display, and state reset across scan navigations.
 */
import { buildScanPage, type ScanPageInput } from "@isagentready/scan-page/build";
import type { ScanPage } from "@isagentready/scan-page/model";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { completeResult } from "../../api/test/support/results.ts";
import { dependencies } from "../../../packages/scan-page/test/dependencies.ts";
import { currentScan, pageInput, previousScan } from "../../../packages/scan-page/test/fixtures.ts";
import { ScanPageView } from "../src/pages/scan/scan-page.tsx";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const startScanMock = vi.fn<() => Promise<{ readonly kind: string; readonly domain?: string }>>();

vi.mock("../src/pages/scan/server-functions.ts", () => ({
  startScan: () => startScanMock(),
  checkScanUrl: () => Promise.resolve({ ok: true, data: { ok: true, message: null } }),
  pollScanState: () => Promise.resolve({ ok: false, error: { kind: "unavailable" } }),
  loadScanExport: () => Promise.resolve({ ok: false, error: { kind: "unavailable" } }),
  requestReport: () => Promise.resolve({ ok: false, error: { kind: "unavailable" } }),
}));

const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ["/en/scan/example.com"] }),
});

const scanPage = (input: ScanPageInput): ScanPage => {
  const model = buildScanPage(dependencies, input);
  return model.kind === "scan" ? model : expect.unreachable("expected a scan page");
};

const scoredV4 = (
  domain: string,
  id: string,
  failed: ReadonlyArray<string> = ["1.2"],
): ScanPage => {
  const run = completeResult(failed);
  const scan = currentScan({
    id,
    methodology_version: "2027-01",
    surface_classification: { surfaces: run.surfaces },
    categories: run.categories.map((category) => ({
      ...category,
      weight: 0,
      checkpoints: category.checkpoints.map((cp) => ({ ...cp, checkpoint_id: cp.id })),
    })),
  });
  return scanPage({ ...pageInput(scan), domain });
};

describe("scan page browser interactions", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    startScanMock.mockReset();
  });

  afterEach(() => {
    container.remove();
  });

  it("dismisses an inline rescan notice, re-shows it on retry, and clears it for another domain", async () => {
    startScanMock.mockResolvedValue({ kind: "cooldown", domain: "example.com" });
    const root = createRoot(container);
    const first = scoredV4("example.com", currentScan().id);
    const second = scoredV4("other.example", previousScan().id);

    const mount = (model: ScanPage): void => {
      act(() => {
        root.render(
          <RouterContextProvider router={router}>
            <ScanPageView model={model} locale="en" site="isagentready" post={null} />
          </RouterContextProvider>,
        );
      });
    };

    const submitRescan = async (): Promise<void> => {
      await act(async () => {
        const form = container.querySelector<HTMLFormElement>("form[data-rescan-form]");
        form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });
    };

    mount(first);
    await submitRescan();

    const notice = container.querySelector('[data-rescan-notice="recent"]');
    expect(notice).not.toBeNull();
    expect(notice?.className).not.toContain("toast-top");

    act(() => {
      notice?.querySelector<HTMLButtonElement>('button[aria-label="close"]')?.click();
    });
    expect(container.querySelector('[data-rescan-notice="recent"]')).toBeNull();

    await submitRescan();
    expect(container.querySelector('[data-rescan-notice="recent"]')).not.toBeNull();

    mount(second);
    expect(container.querySelector('[data-rescan-notice="recent"]')).toBeNull();

    act(() => root.unmount());
  });

  it("resets the active profile filter when another scan loads", () => {
    const root = createRoot(container);
    const first = scoredV4("example.com", currentScan().id);
    const second = scoredV4("other.example", previousScan().id);

    const mount = (model: ScanPage): void => {
      act(() => {
        root.render(
          <RouterContextProvider router={router}>
            <ScanPageView model={model} locale="en" site="isagentready" post={null} />
          </RouterContextProvider>,
        );
      });
    };

    mount(first);
    act(() => {
      container
        .querySelector<HTMLButtonElement>('[data-profile-lens="ai_search_visibility"]')
        ?.click();
    });
    expect(
      container
        .querySelector('[data-profile-lens="ai_search_visibility"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");

    mount(second);
    expect(
      container
        .querySelector('[data-profile-lens="ai_search_visibility"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("false");

    act(() => root.unmount());
  });

  it.each([
    ["a category tile", "a[data-category-tile]", ["1.2", "1.3", "2.1", "3.1", "3.2"]],
    ["a category of the score bar", "[data-composition-category] a", ["1.2"]],
  ])(
    "moves from %s to its section, with and without a profile filter",
    async (_name, links, failed) => {
      const root = createRoot(container);
      act(() => {
        root.render(
          <RouterContextProvider router={router}>
            <ScanPageView
              model={scoredV4("example.com", currentScan().id, failed)}
              locale="en"
              site="isagentready"
              post={null}
            />
          </RouterContextProvider>,
        );
      });
      const lens = (): string | null | undefined =>
        container
          .querySelector('[data-profile-lens="ai_search_visibility"]')
          ?.getAttribute("aria-pressed");
      const tiles = (): ReadonlyArray<HTMLAnchorElement> => [
        ...container.querySelectorAll<HTMLAnchorElement>(links),
      ];
      const target = (tile: HTMLAnchorElement): HTMLDetailsElement | null =>
        container.querySelector<HTMLDetailsElement>(tile.getAttribute("href") ?? "#none");
      const click = (tile: HTMLAnchorElement, init: MouseEventInit = {}): boolean => {
        const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
        act(() => {
          tile.dispatchEvent(event);
        });
        return event.defaultPrevented;
      };
      act(() => {
        container
          .querySelector<HTMLButtonElement>('[data-profile-lens="ai_search_visibility"]')
          ?.click();
      });
      expect(lens()).toBe("true");
      const shown = tiles().find((tile) => target(tile) !== null);
      const hidden = tiles().find((tile) => target(tile) === null);
      if (shown === undefined || hidden === undefined)
        return expect.unreachable("expected a shown and a hidden category");

      // A section that the filter shows: the filter stays, the section opens.
      expect(click(shown)).toBe(true);
      expect(lens()).toBe("true");
      expect(target(shown)?.open).toBe(true);
      expect(window.location.hash).toBe(shown.getAttribute("href"));
      // The same fragment a second time opens the section again.
      act(() => {
        const section = target(shown);
        if (section !== null) section.open = false;
      });
      click(shown);
      expect(target(shown)?.open).toBe(true);

      // A modified click stays with the browser and keeps the filter.
      expect(click(hidden, { metaKey: true })).toBe(false);
      expect(lens()).toBe("true");

      // A section that the filter hides: the filter goes, then the section opens.
      expect(click(hidden)).toBe(true);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(lens()).toBe("false");
      expect(target(hidden)?.open).toBe(true);
      expect(window.location.hash).toBe(hidden.getAttribute("href"));
      act(() => root.unmount());
    },
  );

  it("keeps the result counts of a category when the filter hides rows", () => {
    const root = createRoot(container);
    act(() => {
      root.render(
        <RouterContextProvider router={router}>
          <ScanPageView
            model={scoredV4("example.com", currentScan().id)}
            locale="en"
            site="isagentready"
            post={null}
          />
        </RouterContextProvider>,
      );
    });
    const summary = (): string =>
      container.querySelector("#cat-access_discovery summary")?.textContent ?? "";
    const before = summary();
    expect(before).toContain("1 fail");
    const pass = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith("Pass"),
    );
    act(() => pass?.click());
    expect(pass?.getAttribute("aria-pressed")).toBe("true");
    expect(summary()).toBe(before);
    act(() => root.unmount());
  });

  it("opens the report request when a link names it", () => {
    const root = createRoot(container);
    act(() => {
      root.render(
        <RouterContextProvider router={router}>
          <ScanPageView
            model={scoredV4("example.com", currentScan().id)}
            locale="en"
            site="isagentready"
            post={null}
          />
        </RouterContextProvider>,
      );
    });
    const request = container.querySelector<HTMLDetailsElement>("#detailed-report-request");
    expect(request?.open).toBe(false);
    window.location.hash = "#detailed-report-request";
    act(() => {
      window.dispatchEvent(new Event("hashchange"));
    });
    expect(request?.open).toBe(true);
    window.location.hash = "";
    act(() => root.unmount());
  });

  it("opens enclosing category and target checkpoint for a checkpoint URL fragment", () => {
    window.location.hash = "#cp-ia.ai-crawler-directives";
    const root = createRoot(container);
    const model = scoredV4("example.com", currentScan().id);

    act(() => {
      root.render(
        <RouterContextProvider router={router}>
          <ScanPageView model={model} locale="en" site="isagentready" post={null} />
        </RouterContextProvider>,
      );
    });

    const category = container.querySelector<HTMLDetailsElement>("#cat-access_discovery");
    const checkpoint = container.querySelector<HTMLDetailsElement>(
      "#cp-ia\\.ai-crawler-directives",
    );
    expect(category?.open).toBe(true);
    expect(checkpoint?.open).toBe(true);

    window.location.hash = "";
    act(() => root.unmount());
  });

  it("ignores a late rescan response after navigating to another domain", async () => {
    let resolveFirst: ((value: { readonly kind: string }) => void) | undefined;
    startScanMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const root = createRoot(container);
    const first = scoredV4("example.com", currentScan().id);
    const second = scoredV4("other.example", previousScan().id);

    const mount = (model: ScanPage): void => {
      act(() => {
        root.render(
          <RouterContextProvider router={router}>
            <ScanPageView model={model} locale="en" site="isagentready" post={null} />
          </RouterContextProvider>,
        );
      });
    };

    mount(first);
    act(() => {
      container
        .querySelector<HTMLFormElement>("form[data-rescan-form]")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    mount(second);

    await act(async () => {
      resolveFirst?.({ kind: "cooldown" });
      await Promise.resolve();
    });
    expect(container.querySelector("[data-rescan-notice]")).toBeNull();

    act(() => root.unmount());
  });

  it("updates the inline scan form value when navigating between missing domains", () => {
    const root = createRoot(container);
    const mount = (domain: string): void => {
      act(() => {
        root.render(
          <RouterContextProvider router={router}>
            <ScanPageView
              model={{ kind: "missing", domain }}
              locale="en"
              site="isagentready"
              post={null}
            />
          </RouterContextProvider>,
        );
      });
    };

    mount("first.example");
    expect(container.querySelector<HTMLInputElement>('input[name="scan[url]"]')?.value).toBe(
      "first.example",
    );
    mount("second.example");
    expect(container.querySelector<HTMLInputElement>('input[name="scan[url]"]')?.value).toBe(
      "second.example",
    );

    act(() => root.unmount());
  });
});
