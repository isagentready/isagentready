// @vitest-environment happy-dom
/** A visitor who watches a page scan: the progress, the reload at the end, and the focus. */
import type { subscribeToScanProgress } from "@isagentready/scan-progress/client";
import type { PageScanView } from "@isagentready/scan-page/page-scan";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { POLL_INTERVAL_MS, SOCKET_SILENCE_MS } from "../src/pages/scan/live-progress.ts";
import { PageScanPageView } from "../src/pages/scan/page-scan/page-scan-view.tsx";
import { pageScanView, scanId, stored } from "./fixtures/page-scans.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

type Subscription = Parameters<typeof subscribeToScanProgress>[0];

const sockets: Subscription[] = [];
const pollPage = vi.fn<(input: { readonly data: { readonly scanId: string } }) => unknown>();

vi.mock("@isagentready/scan-progress/client", async (original) => ({
  ...(await original<object>()),
  subscribeToScanProgress: (subscription: Subscription) => {
    sockets.push(subscription);
    return { close: () => undefined };
  },
}));

vi.mock("../src/pages/scan/server-functions.ts", () => ({
  startScan: () => expect.unreachable("a page scan starts no site scan"),
  pollScanState: () => expect.unreachable("the state of a site scan"),
  pollPageScanState: async (input: { readonly data: { readonly scanId: string } }) =>
    pollPage(input),
  loadPageScanPrompt: () => Promise.resolve({ ok: true, data: { text: "the prompt" } }),
}));

const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ["/en/scan/example.com"] }),
});

let container: HTMLDivElement;
let root: Root;

const show = (page: PageScanView): void =>
  act(() => {
    root.render(
      <RouterContextProvider router={router}>
        <PageScanPageView page={page} locale="en" post={null} repeated={false} />
      </RouterContextProvider>,
    );
  });

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  sockets.length = 0;
  pollPage.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

it("follows the progress, reloads at the end, and moves the focus to the result", async () => {
  const invalidate = vi.spyOn(router, "invalidate").mockResolvedValue();
  const report = await stored();
  show(pageScanView({ status: "running" }));
  const [socket] = sockets;
  expect(socket?.url).toContain(scanId);
  const state = {
    scan_id: scanId,
    sequence: 1,
    updated_at: 0,
    error: null,
    queue_position: null,
    message: null,
  };
  act(() =>
    socket?.onState({
      ...state,
      phase: "running",
      checker: "semantics",
      percent: 40,
      steps: { structured_data: "done", semantics: "active" },
    }),
  );
  expect(container.textContent).toContain("Step 2 of 3: checking readable content");
  expect(invalidate).not.toHaveBeenCalled();

  act(() =>
    socket?.onState({ ...state, phase: "completed", checker: null, percent: 100, steps: {} }),
  );
  expect(invalidate).toHaveBeenCalledTimes(1);
  show(pageScanView({ report }));
  expect(container.querySelector("[data-scan-arrival]")?.textContent).toBe("The result is ready.");
  expect(document.activeElement?.id).toBe("result-heading");
  expect(document.activeElement?.textContent).toBe("/docs/start");
});

it("says that a completed result is not readable, and moves the focus to that text", async () => {
  vi.spyOn(router, "invalidate").mockResolvedValue();
  show(pageScanView({ status: "running" }));
  const announced = (): string => container.querySelector("[data-scan-arrival]")?.textContent ?? "";
  act(() =>
    sockets[0]?.onState({
      scan_id: scanId,
      sequence: 1,
      updated_at: 0,
      error: null,
      queue_position: null,
      message: null,
      phase: "completed",
      checker: null,
      percent: 100,
      steps: {},
    }),
  );
  expect(announced()).toBe("");
  show(pageScanView({}));
  expect(announced()).toBe("We cannot read this result");
  expect(document.activeElement?.textContent).toContain("We cannot read this result");
});

it("asks the state of the page scan when the socket does not work", async () => {
  vi.useFakeTimers();
  const invalidate = vi.spyOn(router, "invalidate").mockResolvedValue();
  invalidate.mockClear();
  pollPage.mockReturnValue({
    ok: true,
    data: { status: "failed", queue_position: 0, error_message: "x" },
  });
  show(pageScanView({ status: "pending" }));
  await act(async () => {
    sockets[0]?.onConnectionChange?.("reconnecting");
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(pollPage).toHaveBeenCalledWith({ data: { scanId } });
  expect(invalidate).toHaveBeenCalledTimes(1);
});

it("keeps one chain of polls when the socket drops again during a poll", async () => {
  vi.useFakeTimers();
  const running = {
    ok: true,
    data: { status: "running", queue_position: 0, error_message: null },
  };
  let answerFirstPoll = (): void => undefined;
  const slow = new Promise((resolve) => {
    answerFirstPoll = () => resolve(running);
  });
  pollPage.mockReturnValueOnce(slow).mockReturnValue(running);
  show(pageScanView({ status: "running" }));
  const drop = async (): Promise<void> =>
    act(async () => {
      sockets[0]?.onConnectionChange?.("reconnecting");
      await vi.advanceTimersByTimeAsync(0);
    });

  await drop();
  act(() =>
    sockets[0]?.onState({
      scan_id: scanId,
      sequence: 1,
      updated_at: 0,
      error: null,
      queue_position: null,
      message: null,
      phase: "running",
      checker: null,
      percent: 40,
      steps: {},
    }),
  );
  await drop();
  // The next connection fails too.
  await drop();
  expect(pollPage).toHaveBeenCalledTimes(2);

  // The answer of the first poll comes after the second drop.
  await act(async () => {
    answerFirstPoll();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
  });
  expect(pollPage).toHaveBeenCalledTimes(3);

  act(() => root.unmount());
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
  expect(pollPage).toHaveBeenCalledTimes(3);
});

it("falls back to polling when an open socket stays silent without a terminal event", async () => {
  vi.useFakeTimers();
  const invalidate = vi.spyOn(router, "invalidate").mockResolvedValue();
  invalidate.mockClear();
  pollPage.mockReturnValue({
    ok: true,
    data: { status: "failed", queue_position: 0, error_message: "timed out" },
  });
  show(pageScanView({ status: "running" }));
  // The socket delivers a non-terminal state, then stays open and silent.
  act(() =>
    sockets[0]?.onState({
      scan_id: scanId,
      sequence: 1,
      updated_at: 0,
      error: null,
      queue_position: null,
      message: null,
      phase: "running",
      checker: "semantics",
      percent: 40,
      steps: { semantics: "active" },
    }),
  );
  expect(pollPage).not.toHaveBeenCalled();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(SOCKET_SILENCE_MS + 10);
  });
  expect(pollPage).toHaveBeenCalledTimes(1);
  expect(invalidate).toHaveBeenCalledTimes(1);
});

it("keeps one chain of polls when a silent socket recovers and goes silent again", async () => {
  vi.useFakeTimers();
  const running = {
    ok: true,
    data: { status: "running", queue_position: 0, error_message: null },
  };
  pollPage.mockReturnValue(running);
  show(pageScanView({ status: "running" }));
  const emitRunning = (sequence: number): void =>
    act(() =>
      sockets[0]?.onState({
        scan_id: scanId,
        sequence,
        updated_at: 0,
        error: null,
        queue_position: null,
        message: null,
        phase: "running",
        checker: null,
        percent: 40,
        steps: {},
      }),
    );

  emitRunning(1);
  // First silence starts polling.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SOCKET_SILENCE_MS + 10);
  });
  expect(pollPage).toHaveBeenCalledTimes(1);

  // Socket recovers and stops polling, then goes silent again.
  emitRunning(2);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
  });
  expect(pollPage).toHaveBeenCalledTimes(1);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(SOCKET_SILENCE_MS - POLL_INTERVAL_MS + 10);
  });
  expect(pollPage).toHaveBeenCalledTimes(2);

  // One more poll interval fires only once (single chain).
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
  });
  expect(pollPage).toHaveBeenCalledTimes(3);

  act(() => root.unmount());
  await vi.advanceTimersByTimeAsync(SOCKET_SILENCE_MS + POLL_INTERVAL_MS);
  expect(pollPage).toHaveBeenCalledTimes(3);
});

it("keeps queue position and hides outage banner during a quiet open-socket probe", async () => {
  vi.useFakeTimers();
  const invalidate = vi.spyOn(router, "invalidate").mockResolvedValue();
  invalidate.mockClear();
  pollPage
    .mockReturnValueOnce({
      ok: true,
      data: { status: "pending", queue_position: 0, error_message: null },
    })
    .mockReturnValueOnce({
      ok: true,
      data: { status: "failed", queue_position: 0, error_message: "timed out" },
    });
  show(pageScanView({ status: "pending" }));
  act(() =>
    sockets[0]?.onState({
      scan_id: scanId,
      sequence: 1,
      updated_at: 0,
      error: null,
      queue_position: 3,
      message: "Queued, position 3",
      phase: "queued",
      checker: null,
      percent: 0,
      steps: {},
    }),
  );
  expect(container.textContent).toContain("Position 3 in queue");
  expect(container.querySelector("[data-scan-polling]")).toBeNull();

  // First silence probe gets non-terminal pending: queue position stays, no outage banner.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SOCKET_SILENCE_MS + 10);
  });
  expect(pollPage).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("Position 3 in queue");
  expect(container.querySelector("[data-scan-polling]")).toBeNull();
  expect(container.textContent).not.toContain("Live updates are not available");
  expect(invalidate).not.toHaveBeenCalled();

  // Next probe gets terminal failed: transitions immediately.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
  });
  expect(pollPage).toHaveBeenCalledTimes(2);
  expect(invalidate).toHaveBeenCalledTimes(1);
});
