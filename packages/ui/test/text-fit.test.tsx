/**
 * The text of a command breaks only between words or after a slash, and the Dutch text for "not
 * applicable" stays inside its table cell. Only a browser knows the lines and the widths.
 */
import { overwriteGetLocale } from "@isagentready/i18n";
import { chromium, type Browser } from "playwright";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { CommandText } from "../src/atoms/command-text.tsx";
import { CategoryRankingTable } from "../src/features/category-ranking-table.tsx";
import {
  RankingTable,
  type RankingTableCategory,
  type RankingTableProps,
} from "../src/features/ranking-table.tsx";
import { buildCss, siteStylesheetEntry } from "./build-css.ts";

/** Runs in the page: the text of the command per visible line, and the text of a selection. */
const readLines = (): { readonly lines: ReadonlyArray<string>; readonly selected: string } => {
  const code = document.querySelector("code") ?? document.body;
  const lines: Array<string> = [];
  let top = Number.NaN;
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    for (let index = 0; index < text.length; index += 1) {
      const letter = text.charAt(index);
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const rect = range.getBoundingClientRect();
      const newLine = letter !== " " && !(Math.abs(rect.top - top) < 4);
      if (newLine) {
        lines.push("");
        top = rect.top;
      }
      lines.push(`${lines.pop() ?? ""}${letter}`);
    }
  }
  const selection = document.getSelection();
  selection?.selectAllChildren(code);
  return { lines: lines.map((line) => line.trim()), selected: selection?.toString() ?? "" };
};

/** Runs in the page: each visible "n.v.t." that is wider than the room that it has. */
const countWideCells = (): { readonly found: number; readonly wide: number } => {
  const texts = [...document.querySelectorAll("td [aria-hidden]")].filter(
    (item) => item.textContent === "n.v.t.",
  );
  const wide = texts.filter((item) => {
    const room = item.parentElement ?? item;
    return item.getBoundingClientRect().width > room.getBoundingClientRect().width;
  });
  return { found: texts.length, wide: wide.length };
};

const category: RankingTableCategory = {
  slug: "agent-interfaces",
  label: "Agentinterfaces",
  shortLabel: "Interfaces",
  href: "/c/interfaces",
  active: null,
};

const table: Omit<RankingTableProps, "categories"> = {
  caption: "Websites",
  website: { label: "Website", href: "/s/domain", active: null },
  score: { label: "Score", href: "/s/score", active: null },
  scanned: { label: "Gescand", href: "/s/newest", active: null },
  rows: [
    {
      rank: 1,
      domain: "alpha.example",
      href: "/nl/scan/alpha.example",
      score: 91,
      grade: "A",
      gradeLabel: "Agentklaar",
      band: "green",
      categories: [null, null, null, null],
      scanned: { text: "17 dec", dateTime: "2026-12-17" },
    },
  ],
};

describe("text that must fit", () => {
  let css = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    overwriteGetLocale(() => "nl");
    css = await buildCss(siteStylesheetEntry);
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  const inPage = async <Result,>(
    element: ReactElement,
    width: number,
    read: () => Result,
  ): Promise<Result> => {
    const page = await (browser ?? (await chromium.launch())).newPage({
      viewport: { width, height: 900 },
    });
    await page.setContent(
      `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body>${renderToStaticMarkup(element)}</body></html>`,
    );
    const result = await page.evaluate(read);
    await page.close();
    return result;
  };

  const command =
    "claude plugin install isagentready --marketplace isagentready/isagentready-skills";

  const block = (text: string, characters: number): ReactElement => (
    <code
      className="block font-mono text-[13px] leading-5"
      style={{ width: `${String(characters)}ch` }}
    >
      <CommandText command={text} />
    </code>
  );

  it("breaks a command only at a space or after a slash", async () => {
    const { lines, selected } = await inPage(block(command, 36), 800, readLines);
    expect(lines).toEqual([
      "claude plugin install isagentready",
      "--marketplace isagentready/",
      "isagentready-skills",
    ]);
    expect(selected).toBe(command);
  });

  it("adds no space to a command in the accessibility tree", async () => {
    const page = await (browser ?? (await chromium.launch())).newPage();
    await page.setContent(
      `<style>${css}</style><button>${renderToStaticMarkup(<CommandText command={command} />)}</button>`,
    );
    expect(await page.getByRole("button", { name: command, exact: true }).count()).toBe(1);
    await page.close();
  });

  it("keeps the origin of a URL on one line", async () => {
    const { lines } = await inPage(
      block("curl https://site.example/tools/a-probe.mjs", 24),
      800,
      readLines,
    );
    expect(lines).toEqual(["curl", "https://site.example/", "tools/a-probe.mjs"]);
  });

  it("starts a new line for a long assignment with a hyphen", async () => {
    const { lines } = await inPage(
      block("export EXAMPLE_SITE_ID_NAME=<site-id>", 32),
      800,
      readLines,
    );
    expect(lines).toEqual(["export", "EXAMPLE_SITE_ID_NAME=<site-id>"]);
  });

  it("breaks a long domain that is wider than the box", async () => {
    const { lines } = await inPage(
      block("a-long-subdomain-of-a-long-name.example", 24),
      800,
      readLines,
    );
    expect(lines).toHaveLength(2);
  });

  it.each([1024, 1440])("keeps n.v.t. inside its cell at %i px", async (width) => {
    const categories = (["access-discovery", "readable-content", "interaction"] as const).map(
      (slug) => ({ ...category, slug }),
    );
    expect(
      await inPage(
        <div className="content-product px-6">
          <RankingTable {...table} categories={[...categories, category]} />
        </div>,
        width,
        countWideCells,
      ),
    ).toEqual({ found: 4, wide: 0 });
  });

  it("shows no bar next to a category that does not apply", () => {
    const markup = renderToStaticMarkup(<CategoryRankingTable {...table} category={category} />);
    expect(markup).toMatch(/<span aria-hidden="true" class="[^"]*\bhidden"/);
  });
});
