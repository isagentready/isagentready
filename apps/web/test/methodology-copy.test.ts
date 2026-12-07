/**
 * The product copy of the new stack describes methodology 2027-01, the
 * version of every new scan: 4 weighted headline categories and the grade
 * bands A to F. The category count, the weights and the A+ band of
 * 2026-10-30 must not return in a page, the footer or a meta description.
 * Stored scans of older versions keep their own texts in the report.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import {
  currentCategoryCount,
  currentMethodologyVersion,
} from "@isagentready/scanner/current-version";
import { aboutMarkdown, homeMarkdown } from "../src/server/site-markdown.ts";
import { shellConfig } from "../src/shell/config.ts";
import { sites } from "../src/shell/site.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));

/** The statements of the 2026-10-30 methodology. */
const oldFacts =
  /\b5[ -](weighted |gewogen )?categor|alle 5 |\bfive (weighted )?categor|vijf (gewogen )?categor|A\+ \(95|\(30%\)/iu;

/**
 * Messages that only a stored scan of an older version shows. That scan keeps its own categories.
 * `scan-page.tsx` links a WebMCP Audit result of contract 3.2 to its full 5-category audit.
 */
const olderScanMessages = new Set(["default_view_the_full_5_category_audit_3f85d9a3"]);

interface CatalogMessage {
  readonly id: string;
  readonly msgid: string;
  readonly translations: Readonly<Record<string, ReadonlyArray<string>>>;
}

const catalogMessages: ReadonlyMap<string, CatalogMessage> = new Map(
  ["default", "methodology", "scanner", "web"].flatMap((domain) => {
    const file = join(root, "packages/i18n/catalog", `${domain}.json`);
    const catalog: { readonly messages: ReadonlyArray<CatalogMessage> } = JSON.parse(
      readFileSync(file, "utf8"),
    );
    return catalog.messages.map((message) => [message.id, message] as const);
  }),
);

/** The source files of the pages and the components, without stories and tests. */
const sourceFiles = (folder: string): ReadonlyArray<string> =>
  readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|tsx)$/u.test(file) && !/stories|\.test\./u.test(file))
    .map((file) => join(root, folder, file));

const usedMessages = [
  ...new Set(
    [...sourceFiles("apps/web/src"), ...sourceFiles("packages/ui/src")].flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/\bm\.([a-z0-9_]+)\(/gu)].map(
        (match) => match[1] ?? "",
      ),
    ),
  ),
]
  .filter((id) => !olderScanMessages.has(id))
  .sort();

describe("the methodology in the product copy", () => {
  it("finds the messages that the pages use", () => {
    expect(usedMessages.length).toBeGreaterThan(100);
  });

  it.each(usedMessages)("%s states no fact of methodology 2026-10-30", (id) => {
    const message = catalogMessages.get(id);
    const texts = [message?.msgid ?? "", ...Object.values(message?.translations ?? {}).flat()];
    for (const text of texts) {
      expect(text).not.toMatch(oldFacts);
    }
  });

  it.each([...sourceFiles("apps/web/src"), ...sourceFiles("packages/ui/src")])(
    "%s has no hard-coded fact of methodology 2026-10-30",
    (file) => {
      expect(readFileSync(file, "utf8")).not.toMatch(oldFacts);
    },
  );

  it("gives the shell the facts of the current version", () => {
    expect(shellConfig({}, "isagentready").methodology).toMatchObject({
      version: currentMethodologyVersion,
      categoryCount: currentCategoryCount,
    });
    expect(currentCategoryCount).toBe(4);
  });

  it.each(["en", "nl"] as const)("writes the %s site Markdown for 2027-01", (locale) => {
    const site = sites.isagentready;
    const shell = shellConfig({}, "isagentready");
    for (const text of [homeMarkdown(site, locale), aboutMarkdown(site, shell, locale)]) {
      expect(text).not.toMatch(oldFacts);
      expect(text).toMatch(/\(35%\)|: 35%/u);
    }
  });
});
