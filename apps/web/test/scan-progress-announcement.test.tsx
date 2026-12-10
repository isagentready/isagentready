// @vitest-environment happy-dom
/**
 * The live region of a running scan. It announces a new step status only, and it stays
 * quiet for a progress tick.
 */
import { buildScanPage } from "@isagentready/scan-page/build";
import type { ScanPage } from "@isagentready/scan-page/model";
import type { ScanProgressState, SubscribeOptions } from "@isagentready/scan-progress/client";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { dependencies } from "../../../packages/scan-page/test/dependencies.ts";
import { pageInput } from "../../../packages/scan-page/test/fixtures.ts";
import { ScanPageView } from "../src/pages/scan/scan-page.tsx";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const subscriptions: Array<SubscribeOptions> = [];

vi.mock("@isagentready/scan-progress/client", () => ({
  scanProgressUrl: (origin: string, scanId: string) => `${origin}/progress/${scanId}`,
  subscribeToScanProgress: (options: SubscribeOptions) => {
    subscriptions.push(options);
    return { close: () => undefined };
  },
}));

vi.mock("../src/pages/scan/server-functions.ts", () => ({
  startScan: () => Promise.resolve({ kind: "unavailable" }),
  checkScanUrl: () => Promise.resolve({ ok: true, data: { ok: true, message: null } }),
  pollScanState: () => Promise.resolve({ ok: false, error: { kind: "unavailable" } }),
  loadScanExport: () => Promise.resolve({ ok: false, error: { kind: "unavailable" } }),
  requestReport: () => Promise.resolve({ ok: false, error: { kind: "unavailable" } }),
}));

const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ["/en/scan/example.com"] }),
});

const queuedPage = (): ScanPage => {
  const model = buildScanPage(dependencies, pageInput(null, { queuePosition: 3 }));
  return model.kind === "scan" ? model : expect.unreachable("expected a scan page");
};

describe("the live region of a running scan", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    subscriptions.length = 0;
  });

  afterEach(() => {
    container.remove();
  });

  it("announces step status changes only, also after a reconnect", () => {
    const root = createRoot(container);
    const page = queuedPage();
    act(() => {
      root.render(
        <RouterContextProvider router={router}>
          <ScanPageView model={page} locale="en" site="isagentready" post={null} />
        </RouterContextProvider>,
      );
    });
    const region = (): string | null | undefined =>
      container.querySelector("[data-scan-live-region]")?.textContent;
    let sequence = 0;
    const send = (state: Partial<ScanProgressState>): void => {
      sequence += 1;
      act(() => {
        subscriptions.at(-1)?.onState({
          scan_id: page.scan.id,
          phase: "running",
          checker: null,
          message: null,
          percent: null,
          error: null,
          queue_position: null,
          steps: {},
          sequence,
          updated_at: sequence,
          ...state,
        });
      });
    };

    expect(region()).toBe("");
    send({ phase: "queued", queue_position: 2 });
    expect(region()).toBe("");
    send({ phase: "starting" });
    expect(region()).toBe("");
    send({
      checker: "discovery",
      message: "Checking AI Content Discovery...",
      percent: 5,
      steps: { discovery: "active" },
    });
    expect(region()).toBe("AI Content Discovery: Running");
    // A tick: a new percentage and the same step status.
    send({
      checker: "discovery",
      message: "Checking AI Content Discovery...",
      percent: 12,
      steps: { discovery: "active" },
    });
    expect(region()).toBe("AI Content Discovery: Running");
    send({
      checker: "discovery",
      message: "AI Content Discovery complete",
      percent: 20,
      steps: { discovery: "done" },
    });
    expect(region()).toBe("AI Content Discovery: Done");
    send({
      checker: "security",
      message: "Security & Trust failed",
      percent: 60,
      steps: { discovery: "done", security: "error" },
    });
    expect(region()).toBe("Security & Trust: Failed");
    // A reconnect: the hub sends its step map, so a missed completion reaches the browser.
    send({
      checker: "agent_protocols",
      message: "Checking Agent Protocols...",
      percent: 70,
      steps: { discovery: "done", security: "error", agent_protocols: "active" },
    });
    expect(region()).toBe("Agent Protocols: Running");
    send({
      checker: "training_exposure",
      message: "Checking AI Training Exposure...",
      percent: 95,
      steps: {
        discovery: "done",
        security: "error",
        agent_protocols: "done",
        training_exposure: "active",
      },
    });
    expect(region()).toBe("Agent Protocols: Done. AI Training Exposure: Running");

    const items = [...container.querySelectorAll('#scan-progress [role="listitem"]')];
    expect(items.map((item) => item.querySelector(".sr-only")?.textContent)).toEqual([
      ", Done",
      ", Waiting",
      ", Waiting",
      ", Done",
      ", Failed",
      ", Running",
    ]);
    expect(container.querySelectorAll('[aria-current="step"]')).toHaveLength(1);

    // A retry while disconnected: the browser misses `Starting` and reconnects on `Fetching page...`
    // with an empty step map. Previous attempt outcomes clear at once.
    send({
      phase: "running",
      checker: null,
      message: "Fetching page...",
      percent: 95,
      steps: {},
    });
    const resetItems = [...container.querySelectorAll('#scan-progress [role="listitem"]')];
    expect(resetItems.map((item) => item.querySelector(".sr-only")?.textContent)).toEqual([
      ", Waiting",
      ", Waiting",
      ", Waiting",
      ", Waiting",
      ", Waiting",
      ", Waiting",
    ]);
    act(() => root.unmount());
  });
});
