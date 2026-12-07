/**
 * Writes the synthetic scans of the Phoenix comparison to a JSON file. Both servers get the same
 * scans: `scan-compare.exs` inserts them in Phoenix, and the lane seed route
 * stores them in the local stack. A NUL character becomes U+0001, because PostgreSQL text
 * cannot hold NUL.
 *
 *     node apps/web/scripts/scan-compare-cases.ts <out.json>
 */
import { writeFileSync } from "node:fs";
import {
  currentScan,
  hostileScan,
  olderScan,
  previousScan,
} from "../../../packages/scan-page/test/fixtures.ts";

const out = process.argv[2] ?? "scan-compare.json";

const cases = [
  { domain: "result.compare.test", status: "completed", scans: [previousScan(), currentScan()] },
  { domain: "hostile.compare.test", status: "completed", scans: [hostileScan()] },
  { domain: "older.compare.test", status: "completed", scans: [olderScan()] },
  { domain: "pending.compare.test", status: "pending", scans: [] },
  { domain: "running.compare.test", status: "running", scans: [] },
  {
    domain: "notfound.compare.test",
    status: "failed",
    error: "Domain not found. Check if the URL is correct.",
    scans: [],
  },
  {
    domain: "blocked.compare.test",
    status: "failed",
    error: "This site blocks automated access (HTTP 403).",
    scans: [],
  },
  {
    domain: "timeout.compare.test",
    status: "failed",
    error: "The scan took too long and was stopped. Try again later.",
    scans: [],
  },
  { domain: "canceled.compare.test", status: "canceled", scans: [] },
];

writeFileSync(out, JSON.stringify(cases).replaceAll("\\u0000", "\\u0001"));
process.stdout.write(`${cases.length} cases written to ${out}\n`);
