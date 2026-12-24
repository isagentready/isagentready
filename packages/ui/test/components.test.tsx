/**
 * Compares the React components without a Phoenix story with the Phoenix components.
 *
 * `scripts/render-phoenix.exs` renders each case in the Elixir application and writes
 * `fixtures/phoenix-components.json`. This test renders the case with the same name in React.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { Callout } from "../src/atoms/callout.tsx";
import { legacyScoreBands } from "../src/lib/helpers.tsx";
import { PillNav } from "../src/atoms/pill-nav.tsx";
import { InlineCode, Prose, ProseHeading, ProseList, ProseText } from "../src/atoms/prose.tsx";
import { VsBadge } from "../src/atoms/vs-badge.tsx";
import { Input } from "../src/core/input.tsx";
import { Table } from "../src/core/table.tsx";
import { BlogCard, type BlogPost } from "../src/features/blog-card.tsx";
import { CategoryDetailCard } from "../src/features/category-detail-card.tsx";
import { CategoryScoreChip } from "../src/features/category-score-chip.tsx";
import { CommandBlock } from "../src/features/command-block.tsx";
import { CtaCard } from "../src/features/cta-card.tsx";
import {
  DevToolsCard,
  SkillInstallCard,
  type Platform,
} from "../src/features/platform-install.tsx";
import { RankingRow, type RankingCategory } from "../src/features/ranking-row.tsx";
import { ResultSummaryCard } from "../src/features/result-summary-card.tsx";
import { ShareButtons } from "../src/features/share-buttons.tsx";
import { FileUpload } from "../src/forms/file-upload.tsx";
import { BrandLogo } from "../src/layout/brand-logo.tsx";
import { FlashGroup } from "../src/layout/flash-group.tsx";
import { FocusWrap } from "../src/layout/focus-wrap.tsx";
import { LanguageToggle, ThemeToggle } from "../src/layout/toggles.tsx";
import { normalizeHtml } from "./html.ts";
import { knownDifferences } from "./known-differences.ts";

const fixture: unknown = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "fixtures/phoenix-components.json"), "utf8"),
);

const phoenixHtml = (name: string): string | undefined => {
  const value: unknown =
    typeof fixture === "object" && fixture !== null ? Reflect.get(fixture, name) : undefined;
  return typeof value === "string" ? value : undefined;
};

const post: BlogPost = {
  slug: "agent-ready-checklist",
  title: "The agent ready checklist",
  description: "Ten checks that make a website easy for agents to read.",
  publishedAt: "2026-03-15",
  readingTime: 7,
  tags: ["guides", "webmcp"],
};

const platforms: ReadonlyArray<Platform> = [
  { id: "cli", label: "Terminal", command: "npx skills add isagentready" },
  { id: "editor", label: "Editor", command: "npx skills add isagentready --editor" },
];

const categories: ReadonlyArray<RankingCategory> = [
  {
    category: "discovery",
    label: "AI Content Discovery",
    score: 82,
    weight: 30,
    grade: "A",
    highlights: [{ name: "robots.txt", status: "pass", score: 5, maxScore: 5 }],
  },
  { category: "search", label: "AI Search Signals", score: 64, weight: 20, grade: "C" },
  { category: "semantics", label: "Content & Semantics", score: 71, weight: 20, grade: "B" },
  { category: "protocols", label: "Agent Protocols", score: 35, weight: 15, grade: "D" },
  { category: "security", label: "Security & Trust", score: 90, weight: 15, grade: "A" },
];

type Site = { readonly id: string; readonly domain: string; readonly score: number };

const sites: ReadonlyArray<Site> = [
  { id: "s1", domain: "example.com", score: 82 },
  { id: "s2", domain: "example.org", score: 40 },
];

/** The React render of each Phoenix case, by case name. */
const cases: Readonly<Record<string, () => ReactElement>> = {
  "callout/note": () => <Callout>Agents read the sitemap first.</Callout>,
  "callout/warning": () => (
    <Callout type="warning" className="my-6">
      Do not block all agents.
    </Callout>
  ),
  "vs_badge/md": () => <VsBadge />,
  "vs_badge/sm": () => <VsBadge size="sm" className="mx-2" />,
  "pill_nav/default": () => (
    <PillNav
      id="blog-tags"
      label="Filter posts"
      active="guides"
      items={[
        { id: "all", label: "All", href: "/en/blog" },
        { id: "guides", label: "Guides", href: "/en/blog?tag=guides", icon: "ph-book-open" },
      ]}
    />
  ),
  "prose/default": () => (
    <Prose>
      <ProseHeading level="h2" id="intro">
        Introduction
      </ProseHeading>
      <ProseText>
        Use <InlineCode>llms.txt</InlineCode> for a short summary.
      </ProseText>
      <ProseList type="ol">
        <li>One</li>
        <li>Two</li>
      </ProseList>
      <ProseHeading level="h3">Details</ProseHeading>
      <ProseList>
        <li>Three</li>
      </ProseList>
    </Prose>
  ),
  "input/text": () => (
    <Input
      id="email"
      name="email"
      type="email"
      label="Email"
      value="a@example.com"
      errors={["is invalid"]}
    />
  ),
  "input/select": () => (
    <Input
      id="plan"
      name="plan"
      type="select"
      label="Plan"
      prompt="Choose a plan"
      value="pro"
      options={[
        ["Free", "free"],
        ["Pro", "pro"],
      ]}
    />
  ),
  "input/textarea": () => (
    <Input id="notes" name="notes" type="textarea" label="Notes" value="Line" />
  ),
  "input/checkbox": () => <Input id="terms" name="terms" type="checkbox" label="I agree" value />,
  "input/hidden": () => <Input id="token" name="token" type="hidden" value="abc" />,
  "table/default": () => (
    <Table<Site>
      id="sites"
      rows={sites}
      columns={[
        { label: "Domain", render: (site) => site.domain },
        { label: "Score", render: (site) => site.score },
      ]}
      actions={[(site) => <a href={`/sites/${site.id}`}>Open</a>]}
    />
  ),
  "blog_card/lg": () => <BlogCard id="post-lg" post={post} />,
  "blog_card/md": () => <BlogCard post={post} locale="nl" />,
  "blog_card/sm": () => <BlogCard post={post} editorial className="h-full" />,
  "category_detail_card/default": () => (
    <CategoryDetailCard
      id="detail-discovery"
      category="discovery"
      weight="30%"
      title="AI CONTENT DISCOVERY"
      description="Can agents find and read the content?"
      checkpoints={["robots.txt", "sitemap.xml", "llms.txt"]}
    />
  ),
  "category_detail_card/lg": () => (
    <CategoryDetailCard
      category="security"
      weight="15%"
      icon="ph-lock-bold"
      title="SECURITY"
      description="Is the site safe for agents?"
      heading="lg"
    />
  ),
  "category_score_chip/default": () => (
    <CategoryScoreChip
      label="Discovery"
      fullLabel="AI Content Discovery"
      score={82}
      category="discovery"
      weight={30}
      grade="A"
      highlights={[
        { name: "robots.txt", status: "pass", score: 5, maxScore: 5 },
        { name: "llms.txt", status: "fail", score: 0, maxScore: 3 },
      ]}
      highlighted
    />
  ),
  "category_score_chip/plain": () => (
    <CategoryScoreChip label="API" score={35} category="protocols" />
  ),
  "command_block/default": () => (
    <CommandBlock id="cmd" command="npx isagentready scan example.com" />
  ),
  "cta_card/default": () => (
    <CtaCard
      badgeIcon="ph-rocket"
      badgeText="Monitoring"
      title="Watch your score"
      description="Get an alert when the score drops."
      features={
        <>
          Weekly scans
          {"Alerts by e-mail"}
        </>
      }
      action={
        <a href="/en/monitoring" className="btn">
          Start
        </a>
      }
    />
  ),
  "cta_card/editorial": () => (
    <CtaCard
      badgeIcon="ph-book"
      badgeText="Guide"
      title="Read the guide"
      description="Learn the checks."
      headingLevel="h3"
      editorial
      action={<a href="/en/blog">Read</a>}
    />
  ),
  "skill_install_card/hero": () => (
    <SkillInstallCard
      id="skills"
      platforms={platforms}
      failingCategories={[
        ["discovery", "AI Content Discovery"],
        ["api", "Agent Protocols"],
      ]}
    />
  ),
  "skill_install_card/inline": () => (
    <SkillInstallCard id="skills-inline" variant="inline" platforms={platforms} category="api" />
  ),
  "dev_tools_card/hero": () => (
    <DevToolsCard
      id="dev-tools"
      mcpPlatforms={platforms}
      skillPlatforms={platforms}
      scanLabel="Scan"
      fixLabel="Fix"
    />
  ),
  "dev_tools_card/compact": () => (
    <DevToolsCard
      id="dev-tools-compact"
      variant="compact"
      mcpPlatforms={platforms}
      skillPlatforms={platforms}
      headingLevel="h3"
      editorial
    />
  ),
  "ranking_row/full": () => (
    <RankingRow
      rank={1}
      domain="example.com"
      score={82}
      grade="A"
      band="green"
      categories={categories}
      highlightCategory="protocols"
      href="/en/scan/example.com"
    />
  ),
  "ranking_row/compact": () => (
    <RankingRow
      rank={12}
      domain="example.org"
      score={40}
      grade="C"
      band="orange"
      categories={categories}
      size="compact"
      surface="elevated"
      href="/en/scan/example.org"
    />
  ),
  "result_summary_card/default": () => (
    <ResultSummaryCard
      score={78}
      bands={legacyScoreBands}
      grade="B"
      methodology="Methodology 2026-10-30"
      passed={30}
      partial={6}
      failed={4}
      skipped={2}
      visualization={<div className="gauge">78</div>}
    />
  ),
  "result_summary_card/audit": () => (
    <ResultSummaryCard
      bands={legacyScoreBands}
      passed={10}
      partial={2}
      failed={1}
      coreScoring
      auditMode
      wafContext="cloudflare"
      visualization={<div className="gauge" />}
      profiles={<p>Profiles</p>}
    />
  ),
  "share_buttons/default": () => (
    <ShareButtons
      url="https://isagentready.com/en/scan/example.com"
      title="example.com scores 82"
      actionClass="size-9"
    />
  ),
  "file_upload/default": () => (
    <FileUpload
      id="phx-upload-ref"
      name="evidence"
      accept=".csv"
      label="Evidence"
      helperText="One CSV file."
      errors={["File too large"]}
    />
  ),
  "brand_logo/default": () => <BrandLogo />,
  "brand_logo/large": () => <BrandLogo className="size-12" />,
  "flash_group/default": () => <FlashGroup flash={{ info: "Saved", error: "Failed" }} />,
  "flash_group/reconnect": () => <FlashGroup id="flash" flash={{}} showReconnect />,
  "flash_group/empty": () => <FlashGroup id="flash" flash={{}} />,
  "language_toggle/default": () => <LanguageToggle id="lang-toggle" />,
  "theme_toggle/default": () => <ThemeToggle id="theme-toggle" />,
  "focus_wrap/default": () => (
    <FocusWrap id="dialog" className="p-4">
      <button>One</button>
      <a href="/x">Two</a>
    </FocusWrap>
  ),
};

const differencesOf = (name: string): typeof knownDifferences =>
  knownDifferences.filter(
    (difference) =>
      difference.story === "*" ||
      difference.story === name ||
      name.startsWith(`${difference.story}/`),
  );

/** Applies the known differences that apply to each story or to this case. */
const rewrite = (name: string, html: string): string =>
  differencesOf(name).reduce((result, difference) => difference.phoenix?.(result) ?? result, html);

describe("the known differences", () => {
  it("add the card fill only to a light element with a bg-card class token", () => {
    const card = '<div class="p-6 bg-card-teal text-ink" data-theme="light">A</div>';
    expect(rewrite("cards/card", card)).toBe(
      '<div class="p-6 bg-card-teal text-ink" data-theme="light" data-card-fill="teal">A</div>',
    );
    const hover = '<button class="hover:bg-card-coral" data-theme="light">A</button>';
    const label = '<div aria-label="bg-card-teal" class="p-6" data-theme="light">A</div>';
    const dark = '<div class="bg-card-gold" data-theme="dark">A</div>';
    for (const html of [hover, label, dark]) {
      expect(rewrite("cards/card", html)).toBe(html);
    }
  });

  it("remove the article heading weights only from the prose case", () => {
    const h3 = '<h3 class="text-editorial-heading text-xl font-semibold mt-8 mb-3">A</h3>';
    expect(rewrite("prose/default", h3)).toBe(
      '<h3 class="text-editorial-heading text-xl mt-8 mb-3">A</h3>',
    );
    expect(rewrite("cta_card/default", h3)).toBe(h3);
  });

  it("keep a weight utility next to text-display, so a weight drift in Phoenix stays visible", () => {
    const heading = '<h2 class="text-display text-xl font-semibold">A</h2>';
    expect(rewrite("cta_card/default", heading)).toBe(heading);
  });
});

describe.each(Object.entries(cases))("%s", (name, render) => {
  const redesigned = differencesOf(name).some((difference) => difference.phoenix === undefined);

  it(redesigned ? "differs from Phoenix by design" : "renders like Phoenix", () => {
    const expected = phoenixHtml(name);
    expect(expected, "the case has a Phoenix render").toBeDefined();
    const actual = normalizeHtml(renderToStaticMarkup(render()));
    const reference = normalizeHtml(rewrite(name, expected ?? ""));
    if (redesigned) expect(actual, "remove the entry when it matches").not.toBe(reference);
    else expect(actual).toBe(reference);
  });
});
