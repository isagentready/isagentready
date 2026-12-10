/** Synthetic values of the result view of report contract 4.0 for the stories and tests. */
import type {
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

export const scoredJourney: ReadonlyArray<JourneyStep> = [
  {
    id: "gate",
    label: "Get in",
    icon: "ph-door-open-bold",
    value: "passed",
    state: { kind: "passed" },
  },
  {
    id: "find",
    label: "Find",
    icon: "ph-magnifying-glass-bold",
    value: "100",
    compactValue: "100 · A",
    state: { kind: "scored", band: "green" },
  },
  {
    id: "read",
    label: "Read",
    icon: "ph-book-open-text-bold",
    value: "100",
    compactValue: "100 · A",
    state: { kind: "scored", band: "green" },
  },
  {
    id: "act",
    label: "Act",
    icon: "ph-cursor-click-bold",
    value: "100 · 70",
    detailValue: "Interaction 100 · Agent interfaces 70",
    state: { kind: "scored", band: "orange" },
  },
];

export const gradeCJourney: ReadonlyArray<JourneyStep> = [
  {
    id: "gate",
    label: "Get in",
    icon: "ph-door-open-bold",
    value: "passed",
    state: { kind: "passed" },
  },
  {
    id: "find",
    label: "Find",
    icon: "ph-magnifying-glass-bold",
    value: "56",
    state: { kind: "scored", band: "red" },
  },
  {
    id: "read",
    label: "Read",
    icon: "ph-book-open-text-bold",
    value: "69",
    state: { kind: "scored", band: "orange" },
  },
  {
    id: "act",
    label: "Act",
    icon: "ph-cursor-click-bold",
    value: "100",
    state: { kind: "scored", band: "green" },
  },
];

export const blockedJourney: ReadonlyArray<JourneyStep> = [
  {
    id: "gate",
    label: "Get in",
    icon: "ph-door-open-bold",
    value: "bot challenge",
    state: { kind: "failed" },
  },
  {
    id: "find",
    label: "Find",
    icon: "ph-magnifying-glass-bold",
    value: "not reached",
    state: { kind: "not_reached" },
  },
  {
    id: "read",
    label: "Read",
    icon: "ph-book-open-text-bold",
    value: "not reached",
    state: { kind: "not_reached" },
  },
  {
    id: "act",
    label: "Act",
    icon: "ph-cursor-click-bold",
    value: "not reached",
    state: { kind: "not_reached" },
  },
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

export const gateFacts = [
  { id: "gate", name: "HTTP bot accessibility", ok: false, value: "bot challenge" },
  { id: "robots_txt", name: "robots.txt", ok: true, value: "Passed" },
  { id: "ai_crawler_directives", name: "AI crawler directives", ok: true, value: "Passed" },
] as const;

export const profileOptions = [
  {
    id: "ai_search_visibility",
    label: "AI search visibility",
    value: "100 · A",
    band: "green",
    available: true,
  },
  {
    id: "browser_agent_usability",
    label: "Browser agent usability",
    value: "78 · B",
    band: "green",
    available: true,
  },
  {
    id: "api_tool_readiness",
    label: "API and tool readiness",
    value: "n/a",
    band: null,
    available: false,
  },
] as const;
