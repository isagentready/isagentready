/**
 * Writes the fake host with each recorded state to a file for a browser:
 *
 *     pnpm --filter @isagentready/mcp-app fake-host
 *
 * The toolbar of the page selects the state, the theme and the width. The
 * page needs no server.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fakeHostGallery, type FakeHostSetup } from "../fake-host/page.ts";
import { fieldsOf } from "../src/values.ts";
import { appHtml, scorecardHtml } from "../src/views.ts";

const SITE = "https://isagentready.com";
const root = new URL("../", import.meta.url);
const recorded: unknown = JSON.parse(
  readFileSync(new URL("test/fixtures/tool-results.json", root), "utf8"),
);

const results = fieldsOf(recorded);
/** The results of `compare_websites` are only for the app view. */
const comparisons = Object.keys(results).filter((name) => /^(?:not)?compar/iu.test(name));
const cards = Object.entries(results)
  .filter(([name]) => !comparisons.includes(name))
  .map(([name, result]): [string, FakeHostSetup] => [
    `card ${name}`,
    {
      view: scorecardHtml(SITE),
      protocol: { mode: "strict", toolInput: {}, toolResult: fieldsOf(result) },
      hostContext: { locale: "en-US" },
      hostCapabilities: { openLinks: {} },
    },
  ]);

/**
 * The app view. It opens on Home, and each report that it reads is the recorded
 * one. For a comparison, open a report and select "Compare".
 */
const apps = Object.entries(results).map(([name, result]): [string, FakeHostSetup] => {
  const isComparison = comparisons.includes(name);
  const comparisonResult = fieldsOf(isComparison ? result : results["compared"]);
  return [
    `app ${name}`,
    {
      view: appHtml(SITE),
      protocol: {
        mode: "strict",
        toolInput: {},
        toolResult: { structuredContent: { entry: "global" } },
      },
      hostContext: { locale: name === "v4Dutch" ? "nl-NL" : "en-US" },
      hostCapabilities: { openLinks: {} },
      resourceDomains: [SITE],
      replies: {
        "tools/call get_scan_results": {
          kind: "result",
          result: fieldsOf(isComparison ? results["v4"] : result),
        },
        "tools/call compare_websites": {
          kind: "result",
          result: comparisonResult,
          afterMs: 800,
        },
        "tools/call get_comparison_results": {
          kind: "result",
          result: comparisonResult,
        },
        "tools/call scan_website": { kind: "result", result: fieldsOf(result), afterMs: 800 },
      },
    },
  ];
});

const output = new URL("dist/fake-host.html", root);
mkdirSync(new URL(".", output), { recursive: true });
writeFileSync(output, fakeHostGallery(Object.fromEntries([...apps, ...cards])));
process.stdout.write(`${fileURLToPath(output)}\n`);
