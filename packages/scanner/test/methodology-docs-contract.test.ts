/**
 * Port of `test/isagentready/scanning/methodology_docs_contract_test.exs`:
 * the active methodology documents match the runtime counts, versions,
 * retirements and profile lists.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import claudeMd from "../../../CLAUDE.md?raw";
import checkerBehaviour from "../../../docs/features/checker-behaviour-spec.md?raw";
import checkerSecurity from "../../../docs/features/checker-security-spec.md?raw";
import checkerSemantics from "../../../docs/features/checker-semantics-spec.md?raw";
import checkerStructuredData from "../../../docs/features/checker-structured-data-spec.md?raw";
import designDecisions from "../../../docs/features/design-decisions.md?raw";
import externalParity from "../../../docs/features/external-scanner-parity.md?raw";
import rankings from "../../../docs/features/rankings.md?raw";
import scannerSpecification from "../../../docs/features/scanner-specification.md?raw";
import scoringSpec from "../../../docs/features/scoring-spec.md?raw";
const publicExportMarker = import.meta.glob<string>("../../../.public-export", {
  query: "?raw",
  import: "default",
  eager: true,
});
const isPublicExport = publicExportMarker["../../../.public-export"] !== undefined;
const phoenixLlms = import.meta.glob<string>(
  ["../../../priv/static/llms-full.txt", "../../../priv/static/llms.txt"],
  { query: "?raw", import: "default", eager: true },
);
import publicLlmsFull from "../../../apps/web/public/llms-full.txt?raw";
import publicLlms from "../../../apps/web/public/llms.txt?raw";

const llmsFull = isPublicExport
  ? publicLlmsFull
  : (phoenixLlms["../../../priv/static/llms-full.txt"] ?? "");
const llms = isPublicExport ? publicLlms : (phoenixLlms["../../../priv/static/llms.txt"] ?? "");
import { categoryIds } from "../src/checkpoint.ts";
import {
  isStableCheckpoint,
  methodologyVersion,
  profiles,
  retiredCheckpointIds,
  supportedVersions,
} from "../src/methodology.ts";
import { categoryCheckpointCounts, checkpointCount } from "../src/scoring.ts";

const activeMethodologyFiles = [
  claudeMd,
  llms,
  llmsFull,
  scoringSpec,
  scannerSpecification,
  checkerStructuredData,
  checkerSemantics,
  checkerBehaviour,
  externalParity,
  designDecisions,
];

const profileContract: ReadonlyArray<
  readonly [string, { readonly scored: string; readonly experimental: string }]
> = [
  [
    "AI search visibility",
    {
      scored:
        "1.1 1.2 1.3 1.4 1.5 1.6 1.7 1.8 1.9 1.10 1.11 1.12 1.13 1.15 2.1 2.2 2.3 2.4 2.6 2.7 2.8 2.9 3.1 3.2 3.3 3.5 3.6 3.7 3.12",
      experimental: "4.26",
    },
  ],
  [
    "Browser agent usability",
    {
      scored:
        "1.13 3.1 3.2 3.3 3.4 3.5 3.6 3.7 3.9 3.10 3.11 3.12 3.13 3.14 3.15 5.1 5.3 5.4 5.5 5.6 5.9",
      experimental: "4.1 4.7 4.9 5.11",
    },
  ],
  [
    "API and tool readiness",
    {
      scored:
        "1.9 1.12 1.13 1.14 4.3 4.4 4.5 4.10 4.11 4.17 4.18 4.19 4.20 4.21 4.22 4.23 4.24 4.25 4.28 4.29 4.30 5.1 5.3 5.4 5.5 5.6 5.7 5.9 5.12 5.13 5.14",
      experimental: "4.1 4.6 4.7 4.9 4.26 5.10",
    },
  ],
  [
    "Agentic commerce",
    {
      scored: "1.15 2.3 2.9 4.5 4.17 4.22 4.29 5.1 5.3 5.4 5.5 5.6 5.9 5.12 5.13 5.14",
      experimental: "4.12 4.13 4.14 4.15 4.16 4.27 5.10 5.11",
    },
  ],
];

const categoryLabels: Readonly<Record<string, string>> = {
  discovery: "Discovery",
  structured_data: "Structured Data",
  semantics: "Semantics",
  agent_protocols: "Agent Protocols",
  security: "Security",
};

const lines = (text: string): ReadonlyArray<string> => Str.split(text, "\n");

const checkpointIdsIn = (text: string): ReadonlyArray<string> =>
  Arr.map(Array.from(Str.matchAll(text, /\b[1-5]\.\d+\b/g)), (match) => match[0]);

const markdownProfileIds = (
  markdown: string,
  label: string,
  kind: "scored" | "experimental",
): ReadonlyArray<string> => {
  const line = Arr.findFirst(lines(markdown), (candidate) =>
    Str.startsWith(candidate, `| ${label} |`),
  );
  const cells = Arr.map(
    Arr.filter(Str.split(line._tag === "Some" ? line.value : "", "|"), (cell) => cell !== ""),
    Str.trim,
  );
  return checkpointIdsIn(cells[kind === "scored" ? 1 : 2] ?? "");
};

describe("methodology docs contract", () => {
  it("active checker and scoring docs mirror runtime checkpoint counts", () => {
    for (const category of categoryIds) {
      const count = categoryCheckpointCounts[category];
      expect(Str.includes(scoringSpec, `| ${categoryLabels[category]} | ${count} |`)).toBe(true);
      expect(
        Arr.some(
          lines(checkerBehaviour),
          (line) => Str.includes(line, `| \`:${category}\` |`) && Str.includes(line, `| ${count} `),
        ),
      ).toBe(true);
    }
    const total = checkpointCount();
    expect(
      Str.includes(
        scoringSpec,
        `**Totaal gescoord of als adoption evidence geregistreerd** | **${total}** |`,
      ),
    ).toBe(true);
    expect(Str.includes(designDecisions, `**${total}** geregistreerde checkpoints`)).toBe(true);
    expect(Str.includes(checkerBehaviour, "| 28 active |")).toBe(true);
    expect(Str.includes(checkerBehaviour, "| 22 (4.1-4.24) |")).toBe(false);
    expect(/checkpoint_count\(\)\s*\n73\b/.test(scoringSpec)).toBe(false);
  });

  it("active methodology surfaces publish the current version and retirement boundary", () => {
    expect(Str.includes(Arr.join(activeMethodologyFiles, "\n"), methodologyVersion)).toBe(true);
    for (const id of ["2.5", "3.8", "3.16"]) {
      expect(Str.includes(scannerSpecification, `Retired ${id}`)).toBe(true);
      expect(Str.includes(scannerSpecification, `| ${id} |`)).toBe(false);
      for (const profile of profiles) {
        expect(isStableCheckpoint(id, profile)).toBe(false);
      }
    }
  });

  it("scanner docs publish every supported methodology version and unavailable failure semantics", () => {
    for (const version of supportedVersions) {
      expect(Str.includes(scannerSpecification, version)).toBe(true);
    }
    expect(Str.includes(scannerSpecification, "Score en grade zijn niet")).toBe(true);
    expect(
      Str.includes(
        scannerSpecification,
        "beschikbaar totdat alle vereiste categorieen meetbaar zijn",
      ),
    ).toBe(true);
    expect(
      Str.includes(
        scannerSpecification,
        "blijft als nulscore met het oorspronkelijke categorischem maximum in de noemer",
      ),
    ).toBe(false);
  });

  it("scanner architecture documents current report versions, module counts and retirements", () => {
    expect(Str.includes(scannerSpecification, "v1-, v2- en v3-weergaven")).toBe(true);
    expect(/Onvolledige huidige scans bewaren alleen\s+v3/.test(scannerSpecification)).toBe(true);
    expect(Str.includes(scannerSpecification, "v1- en v2-weergave")).toBe(false);
    expect(
      Str.includes(
        scannerSpecification,
        "structured_data_checker.ex        # Categorie 2: Structured Data (8 checks)",
      ),
    ).toBe(true);
    expect(
      Str.includes(
        scannerSpecification,
        "semantics_checker.ex              # Categorie 3: Content & Semantics (14 checks)",
      ),
    ).toBe(true);
    expect(Str.includes(scannerSpecification, "Structured Data (9 checks)")).toBe(false);
    expect(Str.includes(scannerSpecification, "Content & Semantics (16 checks)")).toBe(false);
    const afterTraining = Str.split(scannerSpecification, "## Training Exposure")[1] ?? "";
    const [retirementSummary] = Str.split(afterTraining, "## Verified monitoring contract");
    for (const id of retiredCheckpointIds()) {
      expect(Str.includes(retirementSummary, `Retired ${id}`)).toBe(true);
    }
  });

  it("rankings SEO example bounds the score to measured methodology coverage", () => {
    expect(
      Str.includes(
        rankings,
        "Compare measured stable-core coverage for scanned websites under the selected methodology.",
      ),
    ).toBe(true);
    expect(Str.includes(rankings, "Static scores do not predict agent task success.")).toBe(true);
    expect(
      Str.includes(rankings, "See how the world's top websites score on AI agent readiness."),
    ).toBe(false);
  });

  it("active methodology docs do not publish unsupported population distributions", () => {
    for (const text of [
      "## Verwachte Score Distributie",
      "Verwachte Mediaan",
      "Verwachte P90",
      "Meeste sites landen in Orange",
    ]) {
      expect(Str.includes(scannerSpecification, text)).toBe(false);
    }
    for (const text of [
      "## Verwachte Score Distributie",
      "Percentage Sites",
      "Security is de categorie waar de meeste sites het best scoren",
    ]) {
      expect(Str.includes(checkerSecurity, text)).toBe(false);
    }
  });

  it("scanner profile lists separate scored evidence from experimental non-scored evidence", () => {
    expect(
      Str.includes(
        scannerSpecification,
        "Standaard profielbewijs (Standard, Supported en Emerging)",
      ),
    ).toBe(true);
    expect(Str.includes(scannerSpecification, "Standaard gescoorde evidence")).toBe(false);
    for (const [label, expected] of profileContract) {
      expect(markdownProfileIds(scannerSpecification, label, "scored")).toEqual(
        Str.split(expected.scored, " "),
      );
      expect(markdownProfileIds(scannerSpecification, label, "experimental")).toEqual(
        Str.split(expected.experimental, " "),
      );
    }
  });
});
