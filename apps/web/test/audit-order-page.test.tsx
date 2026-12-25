// @vitest-environment happy-dom
/** The private order page while a load fails: in the real route tree, with a fake order. */
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { routeTree } from "../src/routeTree.gen.ts";
import type { OrderLoad, OrderView } from "../src/server/site-audits.ts";
import { defaultShellConfig } from "../src/shell/context.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const loadAuditOrder =
  vi.fn<(input: { readonly data: { readonly reports: boolean } }) => Promise<OrderLoad>>();
vi.mock("../src/server/audit-order-page.ts", () => ({
  loadAuditOrder: (input: { readonly data: { readonly reports: boolean } }) =>
    loadAuditOrder(input),
}));

const orderId = "0b0c1f4e-7f9a-4c55-9a39-4f1f7c3c2d10";

const running = (checked: number): OrderLoad => {
  const view: OrderView = {
    id: orderId,
    url: "https://example.com/",
    state: "running",
    orderStatus: "paid",
    maxPages: 100,
    progress: { checked, unavailable: 0 },
    queuePlace: null,
    canResume: false,
    canStartNew: false,
    retryAvailable: false,
    retryExhausted: false,
    recheckUntil: null,
    incomplete: false,
    comparison: null,
    live: true,
    report: null,
  };
  return { kind: "view", view };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  loadAuditOrder.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Opens the order page and gives its text. `look` passes the 5 seconds to the next look. */
const openPage = async (onTestFinished: (fn: () => void) => void) => {
  const router = createRouter({
    routeTree,
    context: { shell: defaultShellConfig },
    history: createMemoryHistory({ initialEntries: [`/en/audits/${orderId}`] }),
  });
  await router.load();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
  });
  await act(async () => root.render(<RouterProvider router={router} />));
  return {
    container,
    text: () => container.textContent ?? "",
    look: () =>
      act(async () => {
        vi.advanceTimersByTime(5_000);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }),
  };
};

it("shows an order that did not load as a temporary problem, not as a missing page", async ({
  onTestFinished,
}) => {
  loadAuditOrder.mockResolvedValue({ kind: "unavailable" });
  const page = await openPage(onTestFinished);
  expect(page.text()).toContain("Could not load report. Please try again.");
  expect(page.text()).not.toContain("Page not found");
  const again = page.container.querySelector('[role="alert"] a');
  expect(again?.getAttribute("href")).toBe(`/en/audits/${orderId}`);
});

it("shows a missing order as a missing page", async ({ onTestFinished }) => {
  loadAuditOrder.mockResolvedValue({ kind: "missing" });
  const page = await openPage(onTestFinished);
  expect(page.text()).toContain("Page not found");
});

it("keeps a running audit on the page after a failed load and goes on at the next look", async ({
  onTestFinished,
}) => {
  loadAuditOrder.mockResolvedValueOnce(running(2));
  const page = await openPage(onTestFinished);
  expect(page.text()).toContain("Page 2 of 100");

  // The look sees a change, and the new load of the page fails.
  loadAuditOrder.mockResolvedValueOnce(running(3));
  loadAuditOrder.mockResolvedValueOnce({ kind: "unavailable" });
  await page.look();
  expect(loadAuditOrder).toHaveBeenCalledTimes(3);
  expect(page.text()).toContain("Page 2 of 100");

  // The connection of the browser fails for one look.
  loadAuditOrder.mockRejectedValueOnce(new Error("offline"));
  await page.look();
  expect(page.text()).toContain("Page 2 of 100");

  loadAuditOrder.mockResolvedValue(running(4));
  await page.look();
  expect(page.text()).toContain("Page 4 of 100");
});
