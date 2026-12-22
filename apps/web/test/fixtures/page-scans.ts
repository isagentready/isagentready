/** View models of page scans for the tests of the page scan route, from real scans in memory. */
import { buildPageReport } from "../../../../packages/report/src/page/build.ts";
import type { StoredPageScan } from "../../../../packages/report/src/page/stored-page-scan.ts";
import { buildPageScan } from "@isagentready/scan-page/page-scan-build";
import type { PageScanView } from "@isagentready/scan-page/page-scan";
import * as Effect from "effect/Effect";
import { expect } from "vite-plus/test";
import { storedPage } from "../../../../packages/report/test/support/page-scan.ts";
import { dependencies } from "../../../../packages/scan-page/test/dependencies.ts";

export const scanId = "33333333-3333-4333-8333-333333333333";

type PageInput = Parameters<typeof storedPage>[0];

export const stored = (input?: PageInput): Promise<StoredPageScan> =>
  Effect.runPromise(storedPage(input));

const site = {
  domain: "example.com",
  url: "https://example.com/",
  overall_score: 81,
  letter_grade: "B",
  methodology_version: "2027-01",
  scanned_at: "2027-01-09T10:00:00.000000Z",
} as const;

type Options = {
  readonly status?: PageScanView["scan"]["status"];
  readonly path?: string;
  readonly report?: StoredPageScan | null;
  readonly locale?: "en" | "nl";
  readonly withSite?: boolean;
  readonly score?: "shown" | "withheld";
  readonly recent?: boolean;
  readonly error?: string | null;
};

/** The view of one page scan. Without a report, a completed scan is not readable. */
export const pageScanView = ({
  status = "completed",
  path = "/docs/start",
  report = null,
  locale = "en",
  withSite = true,
  score = "withheld",
  recent = false,
  error = null,
}: Options): PageScanView => {
  const completedAt = Date.parse("2027-01-10T10:00:00Z");
  const model = buildPageScan({
    scan: {
      id: scanId,
      status,
      error_message: error,
      methodology_version: "2027-01",
      completed_at: status === "completed" ? completedAt : null,
    },
    target: { origin: "https://example.com", domain: "example.com", path },
    recent,
    history: [
      { id: scanId, completed_at: completedAt, outcome: "scored" },
      {
        id: "44444444-4444-4444-8444-444444444444",
        completed_at: completedAt - 86_400_000,
        outcome: "not_measurable",
      },
    ],
    report:
      report === null
        ? null
        : buildPageReport({ ...dependencies, host: "isagentready.com" }, report, {
            locale,
            site: withSite ? site : null,
            score,
          }),
  });
  if (model.kind === "missing") {
    return expect.unreachable("expected a page scan");
  }
  return model;
};
