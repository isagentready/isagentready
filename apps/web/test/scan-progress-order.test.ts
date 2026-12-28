/**
 * The order of the progress steps against the real order of the scanner. The test runs the default
 * checkers on a page in memory and folds each progress event as the pipeline does.
 */
import { Fetcher, makeFetcher } from "@isagentready/scanner/fetcher";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import { runScan, ScanProgress } from "@isagentready/scanner/scanner";
import { applyUpdate, initialState } from "@isagentready/scan-progress/messages";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { progressSteps } from "../src/pages/scan/state-views.tsx";

vi.mock("cloudflare:workers", () => ({ env: {} }));

type Steps = ReturnType<typeof progressSteps>;

const url = "https://example.com";

const fetcher = makeFetcher({
  exchange: (request) =>
    Effect.succeed({
      status: request.url === url ? 200 : 404,
      headers: { "content-type": "text/html" },
      body: new TextEncoder().encode("<h1>Example</h1>"),
      final_url: request.url,
    }),
  tcpReachable: () => Effect.succeed(true),
});

/** The steps after each progress event of a scan. */
const scannerProgress = async (target: "site" | "page"): Promise<ReadonlyArray<Steps>> => {
  const views: Array<Steps> = [];
  let state = initialState("scan-1", 0);
  await Effect.runPromise(
    runScan(url, { scanId: "scan-1", methodologyVersion: "2027-01", target }).pipe(
      Effect.provideService(Fetcher, fetcher),
      Effect.provideService(ScanProgress, {
        publish: ({ checker, message, percent }) =>
          Effect.sync(() => {
            state = applyUpdate(state, { _tag: "Progress", checker, message, percent }, 0) ?? state;
            const progress = {
              phase: "running" as const,
              checker: state.checker,
              message: state.message,
              percent: state.percent ?? 0,
              queuePosition: 0,
              error: null,
              steps: state.steps,
              polling: false,
            };
            views.push(progressSteps(progress, target));
          }),
      }),
    ),
  );
  return views;
};

const rank: Readonly<Record<string, number>> = { done: 0, active: 1, pending: 2 };

it.each([
  ["site", ["Readable content", "Interaction", "Agent interfaces", "Access and discovery"]],
  ["page", ["Readable content", "Interaction", "Access and discovery"]],
] as const)("completes the steps of a %s scan from top to bottom", async (target, labels) => {
  const views = await scannerProgress(target);
  expect(views[0]?.map((step) => step.label)).toEqual(labels);
  // Each view has the done steps first, then at most one running step, then the waiting steps.
  for (const view of views) {
    const ranks = view.map((step) => rank[step.status] ?? Number.NaN);
    expect(ranks).toEqual(ranks.toSorted((left, right) => left - right));
    expect(ranks.filter((value) => value === rank["active"]).length).toBeLessThanOrEqual(1);
  }
  expect(views.at(-1)?.map((step) => step.status)).toEqual(labels.map(() => "done"));
  // Interaction never runs alone: Readable content also waits for its only checker.
  const running = views.flatMap((view) =>
    view.filter((step) => step.status === "active").map((step) => step.label),
  );
  expect([...new Set(running)]).toEqual(labels.filter((label) => label !== "Interaction"));
});

it("keeps Access and discovery as the first category of the report", () => {
  expect(version202701.categories.map((category) => category.id)).toEqual([
    "access_discovery",
    "readable_content",
    "interaction",
    "agent_interfaces",
  ]);
});
