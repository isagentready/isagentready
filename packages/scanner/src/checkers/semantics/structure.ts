/**
 * The structure checks on the parsed page: 3.2 (heading hierarchy), 3.3
 * (semantic HTML elements) and 3.4 (accessible landmarks and ARIA).
 */
import * as Arr from "effect/Array";
import { downcase } from "../../elixir.ts";
import { type Checkpoint, reasonCode } from "../../checkpoint.ts";
import { asciiSpace } from "../../regex.ts";
import { explicitRole } from "./accessible.ts";
import type { ElementInfo } from "./document.ts";
import type { SemanticsPage } from "./page.ts";
import { rules } from "./rules.ts";
import { isNonblank } from "./text.ts";

const headingLevels: ReadonlyMap<string, number> = new Map([
  ["h1", 1],
  ["h2", 2],
  ["h3", 3],
  ["h4", 4],
  ["h5", 5],
  ["h6", 6],
]);

interface Heading {
  readonly level: number;
  readonly hasText: boolean;
}

/** `parse_headings/1`: the visible headings in document order. */
const visibleHeadings = (page: SemanticsPage): ReadonlyArray<Heading> =>
  Arr.flatMap(page.tree.elements, (info) => {
    const level = headingLevels.get(info.tag);
    return level === undefined || info.hidden ? [] : [{ level, hasText: info.hasExposedText }];
  });

/** `has_level_skip?/1`: a heading goes down more than one level from the heading before it. */
const hasLevelSkip = (headings: ReadonlyArray<Heading>): boolean =>
  Arr.some(headings, (heading, index) => {
    const previous = headings[index - 1];
    return previous !== undefined && heading.level - previous.level > 1;
  });

const headingWhy =
  "AI agents use headings to build a content outline and determine topic hierarchy. A clear h1→h2→h3 structure helps AI systems extract and summarize your content accurately.";
const headingReferences = [
  {
    title: "MDN Heading Elements",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTML/Element/Heading_Elements",
  },
  {
    title: "W3C Using h1-h6 to identify headings",
    url: "https://www.w3.org/WAI/WCAG22/Techniques/html/H42",
  },
];

export interface HeadingInputs {
  /** The visible headings in document order. */
  readonly headings: ReadonlyArray<Heading>;
  readonly h1Count: number;
  readonly levelSkipped: boolean;
}

export const measureHeadings = (page: SemanticsPage): HeadingInputs => {
  const headings = visibleHeadings(page);
  return {
    headings,
    h1Count: Arr.filter(headings, (heading) => heading.level === 1).length,
    levelSkipped: hasLevelSkip(headings),
  };
};

export type HeadingOutcome = keyof typeof rules.headings.outcomes;

export const decideHeadings = (inputs: HeadingInputs): HeadingOutcome => {
  if (inputs.headings.length === 0) {
    return "missing";
  }
  if (inputs.h1Count === 0) {
    return "noH1";
  }
  if (inputs.levelSkipped) {
    return "levelSkipped";
  }
  return Arr.every(inputs.headings, (heading) => heading.hasText) ? "meaningful" : "emptyText";
};

const headingDetails = (
  outcome: HeadingOutcome,
  inputs: HeadingInputs,
): Pick<Checkpoint, "details" | "details_bindings"> => {
  const total = String(inputs.headings.length);
  switch (outcome) {
    case "missing":
      return { details: "No headings found on the page.", details_bindings: null };
    case "noH1":
      return {
        details: "No <h1> heading found. %{other_headings} other headings present.",
        details_bindings: { other_headings: total },
      };
    case "levelSkipped":
      return {
        details:
          "A heading level is skipped in the document order (for example, <h1> followed by <h3>).",
        details_bindings: null,
      };
    case "emptyText":
      return {
        details: "The heading hierarchy contains empty text content.",
        details_bindings: null,
      };
    case "meaningful":
      return {
        details:
          "Meaningful heading hierarchy: %{h1_count} <h1> element(s), %{total_headings} total headings, no downward level skips.",
        details_bindings: { h1_count: String(inputs.h1Count), total_headings: total },
      };
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

const headingReason = (count: number, h1Count: number, skipped: boolean): string => {
  if (count === 0) {
    return "headings_missing";
  }
  if (h1Count === 0) {
    return "heading_h1_missing";
  }
  return skipped ? "heading_level_skipped" : "heading_empty_text";
};

const headingRecommendation = (status: Checkpoint["status"]): string | null => {
  switch (status) {
    case "partial":
      return "Use sequential heading levels without downward skips (h1 -> h2 -> h3, not h1 -> h3), and give every heading meaningful text. Multiple meaningful h1 elements can represent independent sections. See https://developer.mozilla.org/en-US/docs/Web/HTML/Element/Heading_Elements for heading element documentation.";
    case "fail":
      return "Add a clear <h1> heading and use sequential heading levels (h1 -> h2 -> h3). Proper heading hierarchy helps AI agents understand page structure and content importance. See https://developer.mozilla.org/en-US/docs/Web/HTML/Element/Heading_Elements for heading element documentation.";
    case "pass":
    case "skip":
      return null;
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
};

/** 3.2 Heading hierarchy. */
export const checkHeadingHierarchy = (page: SemanticsPage): Checkpoint => {
  const inputs = measureHeadings(page);
  const outcome = decideHeadings(inputs);
  const { status, score } = rules.headings.outcomes[outcome];
  return {
    id: "3.2",
    name: "Heading hierarchy",
    status,
    score,
    max_score: rules.headings.maxScore,
    reason_code: reasonCode(
      status,
      headingReason(inputs.headings.length, inputs.h1Count, inputs.levelSkipped),
    ),
    observed: {
      h1_count: inputs.h1Count,
      headings: inputs.headings.length,
      level_skipped: inputs.levelSkipped,
    },
    ...headingDetails(outcome, inputs),
    recommendation: headingRecommendation(status),
    why: headingWhy,
    code_example:
      status === "pass"
        ? null
        : `<h1>Page Title</h1>
  <h2>Main Section</h2>
    <h3>Subsection</h3>
    <h3>Subsection</h3>
  <h2>Another Section</h2>
    <h3>Subsection</h3>`,
    references: headingReferences,
  };
};

const semanticTags = new Set(["header", "nav", "main", "footer", "article", "section"]);
const semanticWhy =
  "Browser agents may combine the DOM, accessibility tree, and screenshots. Semantic elements like <main>, <nav>, and <article> provide durable structural meaning across those representations.";
const semanticReferences = [
  {
    title: "MDN Semantics in HTML",
    url: "https://developer.mozilla.org/en-US/docs/Glossary/Semantics#semantics_in_html",
  },
  { title: "W3C HTML5 Document Sections", url: "https://www.w3.org/TR/html52/sections.html" },
];

const isMeaningful = (info: ElementInfo): boolean => !info.hidden && info.hasExposedText;

export interface SemanticElementInputs {
  /** The tags of the visible semantic regions with exposed text, in first-seen order. */
  readonly meaningfulTags: ReadonlyArray<string>;
  /** A visible `main` with exposed text has a visible heading with exposed text. */
  readonly usableMain: boolean;
}

export const measureSemanticElements = (page: SemanticsPage): SemanticElementInputs => {
  // An element with `role="main"` is the main region, as the landmarks of 3.4 read it.
  const tagOf = (info: ElementInfo): string =>
    page.reading === "document" && explicitRole(info) === "main" ? "main" : info.tag;
  return {
    meaningfulTags: Arr.dedupe(
      Arr.flatMap(page.tree.elements, (info) =>
        semanticTags.has(tagOf(info)) && isMeaningful(info) ? [tagOf(info)] : [],
      ),
    ),
    usableMain: Arr.some(
      page.tree.elements,
      (info) => tagOf(info) === "main" && isMeaningful(info) && info.hasExposedHeadingBelow,
    ),
  };
};

export type SemanticElementOutcome = keyof typeof rules.semanticElements.outcomes;

export const decideSemanticElements = (inputs: SemanticElementInputs): SemanticElementOutcome => {
  if (inputs.usableMain) {
    return "usableMain";
  }
  if (inputs.meaningfulTags.length >= 2) {
    return "severalRegions";
  }
  return inputs.meaningfulTags.length === 1 ? "oneRegion" : "none";
};

/** 3.3 Semantic HTML elements. */
export const checkSemanticElements = (page: SemanticsPage): Checkpoint => {
  const inputs = measureSemanticElements(page);
  const { meaningfulTags } = inputs;
  const { status, score } = rules.semanticElements.outcomes[decideSemanticElements(inputs)];
  const passed = status === "pass";
  return {
    id: "3.3",
    name: "Semantic HTML elements",
    status,
    score,
    max_score: rules.semanticElements.maxScore,
    reason_code: reasonCode(
      status,
      meaningfulTags.length === 0 ? "semantic_regions_missing" : "semantic_main_missing",
    ),
    observed: { elements: meaningfulTags },
    ...(meaningfulTags.length > 0
      ? {
          details: "Found meaningful semantic regions: %{elements}.",
          details_bindings: { elements: Arr.join(meaningfulTags, ", ") },
        }
      : {
          details:
            "No meaningful semantic regions found. Empty landmark tags do not describe usable content.",
          details_bindings: null,
        }),
    recommendation: passed
      ? null
      : "Use a meaningful <main> region with a clear heading structure. Add other semantic regions only when they describe actual page content. See https://developer.mozilla.org/en-US/docs/Glossary/Semantics#semantics_in_html for semantic HTML documentation.",
    recommendation_bindings: null,
    why: semanticWhy,
    code_example: passed
      ? null
      : `<body>
  <header>
    <nav><!-- primary navigation --></nav>
  </header>
  <main>
    <article>
      <h1>Page Title</h1>
      <section><!-- content section --></section>
    </article>
  </main>
  <footer><!-- site footer --></footer>
</body>`,
    references: semanticReferences,
  };
};

const landmarkRoles = new Set([
  "main",
  "navigation",
  "banner",
  "contentinfo",
  "complementary",
  "search",
  "region",
]);
const semanticToRole: ReadonlyMap<string, string> = new Map([
  ["main", "main"],
  ["nav", "navigation"],
  ["header", "banner"],
  ["footer", "contentinfo"],
  ["aside", "complementary"],
]);
const additiveAriaAttributes = [
  "aria-label",
  "aria-labelledby",
  "aria-describedby",
  "aria-live",
  "aria-expanded",
  "aria-current",
  "aria-hidden",
];
// `NAME\s*=\s*["']`: each start is the literal name, and each whitespace run follows one start.
const additiveAriaPatterns = Arr.map(
  additiveAriaAttributes,
  (name) => [name, new RegExp(`${name}${asciiSpace}*=${asciiSpace}*["']`, "i")] as const,
);

/** `landmark_role/1`: an explicit landmark role, a native one, or none. */
const landmarkRole = (info: ElementInfo): string | undefined => {
  const explicit = explicitRole(info);
  if (explicit !== undefined) {
    return landmarkRoles.has(explicit) ? explicit : undefined;
  }
  if ((info.tag === "header" || info.tag === "footer") && info.inSectioningElement) {
    return undefined;
  }
  return semanticToRole.get(info.tag);
};

interface Landmark {
  readonly role: string;
  readonly label: string;
}

/**
 * `ambiguous_repeated_landmark_roles/1`: repeated roles without distinct
 * labels, sorted. Many landmarks can share one large label, so each distinct
 * label is lowercased one time.
 */
const ambiguousRoles = (landmarks: ReadonlyArray<Landmark>): ReadonlyArray<string> => {
  const loweredLabels = new Map<string, string>();
  const lowered = (label: string): string => {
    const kept = loweredLabels.get(label);
    if (kept !== undefined) {
      return kept;
    }
    const value = downcase(label);
    loweredLabels.set(label, value);
    return value;
  };
  const groups = new Map<string, Array<Landmark>>();
  for (const landmark of landmarks) {
    const group = groups.get(landmark.role);
    if (group === undefined) {
      groups.set(landmark.role, [landmark]);
    } else {
      group.push(landmark);
    }
  }
  return Arr.sort(
    Arr.flatMap([...groups], ([role, entries]) => {
      if (entries.length <= 1) {
        return [];
      }
      const labels = Arr.filter(
        Arr.map(entries, (entry) => entry.label),
        (label) => isNonblank(label),
      );
      const distinct = new Set(Arr.map(labels, lowered)).size;
      return labels.length === entries.length && distinct === entries.length ? [] : [role];
    }),
    byCodeUnit,
  );
};

const byCodeUnit = (left: string, right: string): -1 | 0 | 1 =>
  left < right ? -1 : left > right ? 1 : 0;

const ariaWhy =
  "ARIA landmarks help AI agents identify page regions (navigation, main content, footer). This is the same API used by screen readers and is increasingly used by AI browsing agents.";
const ariaReferences = [
  { title: "W3C Landmarks Pattern", url: "https://www.w3.org/WAI/ARIA/apg/patterns/landmarks/" },
  {
    title: "MDN ARIA Roles",
    url: "https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Roles",
  },
];

const landmarkReason = (count: number, ambiguous: ReadonlyArray<string>): string => {
  if (count === 0) {
    return "landmarks_missing";
  }
  return ambiguous.length > 0 ? "landmarks_ambiguous_labels" : "landmarks_too_few";
};

const landmarkDetails = (
  types: ReadonlyArray<string>,
  ambiguous: ReadonlyArray<string>,
  foundAttributes: ReadonlyArray<string>,
): Pick<Checkpoint, "details" | "details_bindings"> => {
  const count = String(types.length);
  if (types.length > 0 && ambiguous.length > 0) {
    return {
      details:
        "%{landmark_count} landmark types found, but repeated %{ambiguous_roles} regions need distinct accessible labels.",
      details_bindings: { landmark_count: count, ambiguous_roles: Arr.join(ambiguous, ", ") },
    };
  }
  if (types.length > 0 && foundAttributes.length > 0) {
    return {
      details:
        "%{landmark_count} landmark types (%{landmark_types}) with useful ARIA attributes (%{found_attrs}).",
      details_bindings: {
        landmark_count: count,
        landmark_types: Arr.join(types, ", "),
        found_attrs: Arr.join(foundAttributes, ", "),
      },
    };
  }
  if (types.length > 0) {
    return {
      details:
        "%{landmark_count} landmark types found (%{landmark_types}). Native semantic landmarks need no redundant ARIA roles.",
      details_bindings: { landmark_count: count, landmark_types: Arr.join(types, ", ") },
    };
  }
  return { details: "No native or explicit landmark regions found.", details_bindings: null };
};

const landmarkRecommendation = (status: Checkpoint["status"]): string | null => {
  switch (status) {
    case "partial":
      return "Use native semantic elements for page regions and give repeated landmarks of the same type distinct accessible labels. Add ARIA roles only when native HTML cannot express the landmark. See https://www.w3.org/WAI/ARIA/apg/patterns/landmarks/ for the W3C landmarks pattern.";
    case "fail":
      return "No page landmarks found. Use semantic HTML elements: <header>, <nav>, <main>, <footer>. These automatically create ARIA landmarks for assistive technology and AI agents. See https://www.w3.org/WAI/ARIA/apg/patterns/landmarks/ for the W3C landmarks pattern.";
    case "pass":
    case "skip":
      return null;
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
};

export interface LandmarkInputs {
  /** The landmark types, unique and sorted. */
  readonly types: ReadonlyArray<string>;
  /** The repeated landmark types without distinct labels, sorted. */
  readonly ambiguousRoles: ReadonlyArray<string>;
  /** The additive ARIA attributes that occur in the raw page. They change only the details. */
  readonly foundAttributes: ReadonlyArray<string>;
}

export const measureLandmarks = (page: SemanticsPage): LandmarkInputs => {
  const landmarks = Arr.flatMap(page.tree.elements, (info): ReadonlyArray<Landmark> => {
    const role = landmarkRole(info);
    return role !== undefined && !info.hidden && page.text.hasDescendantContent(info)
      ? [{ role, label: page.text.label(info) }]
      : [];
  });
  return {
    types: Arr.sort(Arr.dedupe(Arr.map(landmarks, (landmark) => landmark.role)), byCodeUnit),
    ambiguousRoles: ambiguousRoles(landmarks),
    foundAttributes: Arr.flatMap(additiveAriaPatterns, ([name, pattern]) =>
      pattern.test(page.html) ? [name] : [],
    ),
  };
};

export type LandmarkOutcome = keyof typeof rules.landmarks.outcomes;

export const decideLandmarks = (inputs: LandmarkInputs): LandmarkOutcome => {
  if (inputs.types.length >= rules.landmarks.minPassTypes && inputs.ambiguousRoles.length === 0) {
    return "distinct";
  }
  return inputs.types.length >= 1 ? "partial" : "none";
};

/** 3.4 Accessible landmarks & ARIA. */
export const checkAriaLandmarks = (page: SemanticsPage): Checkpoint => {
  const inputs = measureLandmarks(page);
  const { types, ambiguousRoles: ambiguous, foundAttributes } = inputs;
  const { status, score } = rules.landmarks.outcomes[decideLandmarks(inputs)];
  return {
    id: "3.4",
    name: "Accessible landmarks & ARIA",
    status,
    score,
    max_score: rules.landmarks.maxScore,
    reason_code: reasonCode(status, landmarkReason(types.length, ambiguous)),
    observed: { landmark_types: types, ambiguous_roles: ambiguous },
    ...landmarkDetails(types, ambiguous, foundAttributes),
    recommendation: landmarkRecommendation(status),
    why: ariaWhy,
    code_example:
      status === "pass"
        ? null
        : `<!-- Semantic elements provide implicit ARIA landmarks -->
<header><!-- banner landmark -->
  <nav aria-label="Primary"><!-- navigation landmark -->
    <a href="/" aria-current="page">Home</a>
  </nav>
</header>
<main><!-- main landmark -->
  <article>...</article>
</main>
<footer><!-- contentinfo landmark --></footer>`,
    references: ariaReferences,
  };
};

// ── ia.semantic-structure (2027-01) ──────────────────────────────────────

/**
 * The ARIA part of the merged semantic structure checkpoint, in thirds of
 * its share: 2 when every repeated landmark has a distinct label, 1 when one
 * does not, 0 without any landmark. The count of landmark types is not part
 * of it, because 3.3 already counts the regions: a landmark element counts
 * one time.
 */
const ariaPart = (inputs: LandmarkInputs): 0 | 1 | 2 =>
  inputs.types.length === 0 ? 0 : inputs.ambiguousRoles.length > 0 ? 1 : 2;

/**
 * `ia.semantic-structure`, the merge of 3.3 and 3.4 under `2027-01`: two
 * thirds of the 3.3 share plus one third of the ARIA part. The maximum is
 * 120, so each part is an integer: 4 times the 3.3 score (of 20) plus 20
 * times the ARIA part.
 */
export const checkSemanticStructure = (page: SemanticsPage): Checkpoint => {
  const elements = checkSemanticElements(page);
  const landmarks = checkAriaLandmarks(page);
  const aria = ariaPart(measureLandmarks(page));
  const score = 4 * elements.score + 20 * aria;
  const status = score === 120 ? "pass" : score === 0 ? "fail" : "partial";
  const source = elements.status !== "pass" ? elements : landmarks;
  return {
    ...source,
    id: "ia.semantic-structure",
    name: "Semantic structure and landmarks",
    status,
    score,
    max_score: 120,
    reason_code: status === "pass" ? null : (elements.reason_code ?? landmarks.reason_code ?? null),
    observed: {
      elements: elements.observed ?? null,
      landmarks: landmarks.observed ?? null,
      aria_part: aria,
    },
  };
};
