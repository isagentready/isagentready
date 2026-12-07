/**
 * Stores the synthetic scans of the scan page comparison in a local stack that runs with
 * `SCAN_PAGE_TEST_SEED=1`. Phoenix gets the same scans from `scan-compare.exs`.
 *
 *     node apps/web/scripts/scan-compare-seed.ts <api-origin> <cases.json>
 */
import { readFile } from "node:fs/promises";

type Case = {
  readonly domain: string;
  readonly status: string;
  readonly error?: string;
  readonly scans: ReadonlyArray<Readonly<Record<string, unknown>>>;
};

const isCase = (value: unknown): value is Case =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "domain") === "string" &&
  Array.isArray(Reflect.get(value, "scans"));

const [api = "http://localhost:1340", file = ".scan-compare/cases.json"] = process.argv.slice(2);
const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
const cases = Array.isArray(parsed) ? parsed.filter(isCase) : [];

for (const entry of cases) {
  const scans = entry.scans.length === 0 ? [{}] : entry.scans;
  for (const stored of scans) {
    // The Phoenix cases carry browser task runs. The TypeScript stack has no browser probe.
    const { categories, browser_task_runs: _runs, ...scan } = stored;
    const response = await fetch(`${api}/internal/test/scans`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        domain: entry.domain,
        methodology_version: scan["methodology_version"] ?? "2026-10-30",
        overall_score: scan["overall_score"] ?? null,
        status: scan["status"] ?? entry.status,
        ...(entry.error === undefined ? {} : { error_message: entry.error }),
        document: { scan, categories: categories ?? [] },
      }),
    });
    process.stdout.write(`${response.status} ${entry.domain} ${await response.text()}\n`);
  }
}
