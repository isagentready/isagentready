// @vitest-environment happy-dom
/**
 * The finite id lists of the usage events must match the ids that the components render. A
 * stale id in the list, or a new id that the list lacks, fails this test.
 */
import { installTools, snippetIds } from "@isagentready/ui/usage-events";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { highlightLanguages } from "../../../packages/ui/src/lib/highlight-languages.ts";
import copy from "../src/pages/page-copy.json";
import { DevelopersView } from "../src/routes/$locale/developers.tsx";
import { defaultShellConfig } from "../src/shell/context.ts";
import { mcpPlatforms, skillPlatforms } from "../src/shell/dev-tools.ts";

// The happy-dom `URL` does not resolve a file URL, so the roots use the test directory.
const roots = [
  join(import.meta.dirname, "../src"),
  join(import.meta.dirname, "../../../packages/ui/src"),
];

const sources = (directory: string): ReadonlyArray<string> =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      return sources(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });

/** Each literal snippet id in a component: `snippet="x"`, `snippet: "x"` or a default `snippet = "x"`. */
const literalSnippets = (): ReadonlyArray<string> =>
  roots
    .flatMap(sources)
    .filter((path) => !path.endsWith("usage-events.ts"))
    .flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(/\bsnippet\s*[=:]\s*\{?\s*"([^"]+)"/g)].map(
        (match) => match[1] ?? "",
      ),
    );

const locales = ["en", "nl"] as const;
const siteKeys = ["isagentready", "webmcpaudit"] as const;

/** Each site and locale of the developers page. */
const developerPages = siteKeys.flatMap((siteKey) =>
  locales.map((locale) => ({ siteKey, locale })),
);

/** The snippet ids that the developers page renders, in page order. */
const developerSnippets = ({
  siteKey,
  locale,
}: (typeof developerPages)[number]): ReadonlyArray<string> =>
  [
    ...renderToStaticMarkup(
      <DevelopersView context={{ locale, shell: { ...defaultShellConfig, siteKey } }} />,
    ).matchAll(/data-copy-snippet="([^"]*)"/g),
  ].map((match) => match[1] ?? "");

/** The ids of the probe step buttons of one developers page. */
const probeButtons = (page: (typeof developerPages)[number]): ReadonlyArray<string> => {
  const ids = developerSnippets(page);
  const first = ids.indexOf("probe-step-1");
  return first === -1
    ? []
    : ids.slice(first, first + copy.developer[page.siteKey][page.locale].probeCommands.length);
};

const sorted = (values: Iterable<string>): ReadonlyArray<string> => [...new Set(values)].sort();

describe("the usage id lists", () => {
  it("hold each install tool of the install cards, and no other tool", () => {
    expect(sorted(installTools)).toEqual(
      sorted([...mcpPlatforms, ...skillPlatforms].map((platform) => platform.id)),
    );
  });

  it("give each probe step of the developers page its own id, in page order", () => {
    for (const page of developerPages) {
      const steps = copy.developer[page.siteKey][page.locale].probeCommands;
      expect(probeButtons(page)).toEqual(steps.map((_, index) => `probe-step-${index + 1}`));
    }
  });

  it("hold each snippet id that a component renders, and no other id", () => {
    const rendered = [
      ...literalSnippets(),
      ...installTools,
      ...highlightLanguages.map((language) => `code-${language}`),
      ...developerPages.flatMap(probeButtons),
    ];
    expect(sorted(snippetIds)).toEqual(sorted(rendered));
    // Each id that the developers page renders is a known id.
    for (const page of developerPages) {
      expect(snippetIds).toEqual(expect.arrayContaining([...developerSnippets(page)]));
    }
  });
});
