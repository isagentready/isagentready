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
import { scorecardHtml } from "../src/views.ts";

const root = new URL("../", import.meta.url);
const recorded: unknown = JSON.parse(
  readFileSync(new URL("test/fixtures/tool-results.json", root), "utf8"),
);

const states = Object.entries(fieldsOf(recorded)).map(([name, result]): [string, FakeHostSetup] => [
  name,
  {
    view: scorecardHtml("https://isagentready.com"),
    protocol: { mode: "strict", toolInput: {}, toolResult: fieldsOf(result) },
    hostContext: { locale: "en-US" },
    hostCapabilities: { openLinks: {} },
  },
]);

const output = new URL("dist/fake-host.html", root);
mkdirSync(new URL(".", output), { recursive: true });
writeFileSync(output, fakeHostGallery(Object.fromEntries(states)));
process.stdout.write(`${fileURLToPath(output)}\n`);
