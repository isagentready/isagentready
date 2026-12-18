/** Synthetic values of the result view of report contract 4.0 for the stories and tests. */
import type { NextFixEstimate, NextFixVerification } from "../../src/features/next-fix-card.tsx";
import type { ProfileOption } from "../../src/features/profile-filter.tsx";
import type {
  CategoryTile,
  CompositionCategory,
  CompositionGroup,
} from "../../src/features/score-composition.tsx";
import type { GradeScaleBand } from "../../src/features/grade-scale.tsx";
import type { JourneyStep } from "../../src/features/journey-strip.tsx";
import { headlineCategoryStyles } from "../../src/lib/helpers.tsx";

export const gradeBands202701: ReadonlyArray<GradeScaleBand> = [
  { grade: "A", min: 90, band: "green" },
  { grade: "B", min: 75, band: "green" },
  { grade: "C", min: 60, band: "orange" },
  { grade: "D", min: 40, band: "red" },
  { grade: "F", min: 0, band: "red" },
];

export const gradeLabel = "Grade bands: A from 90, B from 75, C from 60, D from 40, F below 40.";

const passedGate: JourneyStep = {
  id: "gate",
  label: "Get in",
  detail: "The home page answered the scanner with HTTP 200.",
  state: { kind: "passed", label: "Passed" },
};

export const scoredJourney: ReadonlyArray<JourneyStep> = [
  passedGate,
  {
    id: "find",
    label: "Find",
    detail: "All checks passed",
    state: { kind: "scored", points: "35 / 35 pts" },
  },
  {
    id: "read",
    label: "Read",
    detail: "All checks passed",
    state: { kind: "scored", points: "35 / 35 pts" },
  },
  {
    id: "act",
    label: "Act",
    detail: "Live MCP verification",
    state: { kind: "scored", points: "26 / 30 pts" },
  },
];

export const gradeCJourney: ReadonlyArray<JourneyStep> = [
  passedGate,
  {
    id: "find",
    label: "Find",
    detail: "robots.txt, XML sitemap and 2 more",
    state: { kind: "scored", points: "23 / 41 pts" },
  },
  {
    id: "read",
    label: "Read",
    detail: "Server-side rendered content",
    state: { kind: "scored", points: "28 / 41 pts" },
  },
  {
    id: "act",
    label: "Act",
    detail: "No interface to measure",
    state: { kind: "unscored", label: "n/a" },
  },
];

export const blockedJourney: ReadonlyArray<JourneyStep> = [
  {
    id: "gate",
    label: "Get in",
    detail: "The home page gave the scanner a bot challenge.",
    state: { kind: "failed", label: "Failed" },
  },
  { id: "find", label: "Find", state: { kind: "not_reached", label: "Not reached" } },
  { id: "read", label: "Read", state: { kind: "not_reached", label: "Not reached" } },
  { id: "act", label: "Act", state: { kind: "not_reached", label: "Not reached" } },
];

const access: CompositionCategory = {
  id: "access_discovery",
  label: "Access and discovery",
  note: "35 of 100 pts",
  ...headlineCategoryStyles["access-discovery"],
  share: 35,
  shareText: "35 pts",
  percentage: 100,
  grade: "A",
  band: "green",
  lost: "0 pts",
  losesPoints: false,
};

const readable: CompositionCategory = {
  ...access,
  id: "readable_content",
  label: "Readable content",
  ...headlineCategoryStyles["readable-content"],
};

const interaction: CompositionCategory = {
  ...access,
  id: "interaction",
  label: "Interaction",
  note: "15 of 100 pts",
  ...headlineCategoryStyles["interaction"],
  share: 15,
  shareText: "15 pts",
};

const agentInterfaces: CompositionCategory = {
  ...interaction,
  id: "agent_interfaces",
  label: "Agent interfaces",
  ...headlineCategoryStyles["agent-interfaces"],
  percentage: 70,
  grade: "C",
  band: "orange",
  lost: "-4.5 pts",
  losesPoints: true,
};

const groups = (
  find: ReadonlyArray<CompositionCategory>,
  read: ReadonlyArray<CompositionCategory>,
  act: ReadonlyArray<CompositionCategory>,
): ReadonlyArray<CompositionGroup> => [
  { id: "find", label: "Find", icon: "ph-magnifying-glass-bold", categories: find },
  { id: "read", label: "Read", icon: "ph-book-open-text-bold", categories: read },
  { id: "act", label: "Act", icon: "ph-cursor-click-bold", categories: act },
];

export const scoredComposition = groups([access], [readable], [interaction, agentInterfaces]);

/** A grade C site without an agent interface: that category does not count. */
export const gradeCComposition = groups(
  [
    {
      ...access,
      share: 41,
      shareText: "41 pts",
      percentage: 56,
      grade: "D",
      band: "red",
      lost: "-18.1 pts",
      losesPoints: true,
    },
  ],
  [
    {
      ...readable,
      share: 41,
      shareText: "41 pts",
      percentage: 69,
      grade: "C",
      band: "orange",
      lost: "-12.8 pts",
      losesPoints: true,
    },
  ],
  [
    { ...interaction, share: 18, shareText: "18 pts" },
    {
      ...agentInterfaces,
      note: "Not applicable: no API or MCP server advertised",
      share: null,
      shareText: null,
      percentage: null,
      grade: null,
      band: null,
      lost: null,
      losesPoints: false,
    },
  ],
);

export const compositionText = {
  caption: "Category scores and the points that each category loses",
  headers: { category: "Category", score: "Score", lost: "Points lost" },
  notScored: "n/a",
};

export const profileOptions: ReadonlyArray<ProfileOption> = [
  {
    id: "ai_search_visibility",
    label: "AI search visibility",
    note: "Purpose profile",
    value: "100",
    band: "green",
    available: true,
  },
  {
    id: "browser_agent_usability",
    label: "Browser agent usability",
    note: "Purpose profile",
    value: "78",
    band: "green",
    available: true,
  },
  {
    id: "api_tool_readiness",
    label: "API and tool readiness",
    note: "No API or MCP server advertised",
    value: "n/a",
    band: null,
    available: false,
  },
];

export const categoryTiles: ReadonlyArray<CategoryTile> = [
  {
    id: "access_discovery",
    label: "Access and discovery",
    tone: "discovery",
    points: { earned: 0, max: 41 },
    stateText: "n/a",
    href: "#cat-access_discovery",
    accessibleLabel: "Access and discovery: 0 of 41",
    step: "Find",
    summary: "4 fail, 2 partial",
  },
  {
    id: "readable_content",
    label: "Readable content",
    tone: "semantics",
    points: { earned: 26, max: 41 },
    stateText: "n/a",
    href: "#cat-readable_content",
    accessibleLabel: "Readable content: 26 of 41",
    step: "Read",
    summary: "2 fail, 1 partial",
  },
  {
    id: "interaction",
    label: "Interaction",
    tone: "protocols",
    points: { earned: 16, max: 18 },
    stateText: "n/a",
    href: "#cat-interaction",
    accessibleLabel: "Interaction: 16 of 18",
    step: "Act",
    summary: "1 partial",
  },
  {
    id: "agent_interfaces",
    label: "Agent interfaces",
    tone: "security",
    points: null,
    stateText: "n/a",
    href: "#cat-agent_interfaces",
    accessibleLabel: "Agent interfaces: not applicable",
    step: "Act",
    summary: "No API or MCP server advertised",
  },
];

/** The estimate of a fix that moves the grade from C to B. */
export const fixEstimate: NextFixEstimate = {
  before: { score: 69, grade: "C" },
  after: { score: 87, grade: "B" },
  gain: "+18 pts",
  category: { label: "Access and discovery", before: 23, after: 41, max: 41 },
};

export const fixVerification: NextFixVerification = {
  command: "curl -sf https://example.com/robots.txt",
  note: "Expected: no Disallow: / rule applies to GPTBot.",
};
