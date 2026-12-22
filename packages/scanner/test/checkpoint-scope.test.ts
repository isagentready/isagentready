/**
 * The scope of each checkpoint of `2027-01`. The table is the one in
 * docs/architecture/page-scans.md, section "Checkpoint scopes".
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import design from "../../../docs/architecture/page-scans.md?raw";
import type {
  CheckpointRole,
  CheckpointScope,
  HeadlineCategoryId,
  VersionCheckpoint,
} from "../src/headline-scoring.ts";
import { headlineCategoryLabels, version202701 } from "../src/methodology-2027-01.ts";

type ScopeRow = readonly [
  scope: CheckpointScope,
  role: CheckpointRole,
  category: HeadlineCategoryId | null,
  ids: string,
];

const table: ReadonlyArray<ScopeRow> = [
  ["page", "gate", null, "1.8"],
  ["page", "headline", "access_discovery", "1.2, 1.5"],
  [
    "page",
    "headline",
    "readable_content",
    "3.1, 3.2, 3.12, 3.6, ia.semantic-structure, 3.5, 3.7, 2.3, 2.4, 2.6, 2.7, 2.8",
  ],
  ["page", "headline", "interaction", "3.13, 3.14, 3.9, 3.10, 3.11, 3.15"],
  ["page", "bonus", null, "1.7, 1.9, 1.6"],
  ["page", "informational", null, "4.1, 4.7, 4.9, 5.10, 5.11"],
  ["page", "hygiene", null, "5.1, 5.3, 5.4, 5.5, 5.6, 5.9"],
  ["page", "usage_preference", null, "te.6"],
  ["origin", "headline", "access_discovery", "1.1, 1.3, 1.13"],
  ["origin", "headline", "agent_interfaces", "4.5, 4.17, 4.19, 4.22, 4.20, ia.agent-auth-metadata"],
  ["origin", "bonus", null, "1.4, 4.3, 4.4, 4.18, 4.10, 4.11, 4.23, 4.25, 5.7"],
  ["origin", "informational", null, "4.12, 4.13, 4.14, 4.15, 4.16, 4.26, 1.14"],
  ["origin", "usage_preference", null, "te.2, te.3, te.4, te.7"],
  ["site", "headline", "readable_content", "ia.site-identity-schema, 2.9"],
  ["site", "bonus", null, "1.15, 4.21, 4.24, 4.28, 4.29, 4.30"],
  ["site", "informational", null, "4.27"],
];

const line = (
  { scope, role, category }: Pick<VersionCheckpoint, "scope" | "role" | "category">,
  id: string,
): string => Arr.join([scope, role, category ?? "none", id], " | ");

describe("the checkpoint scopes of 2027-01", () => {
  it("gives each checkpoint the scope of the table", () => {
    const expected = Arr.flatMap(table, ([scope, role, category, ids]) =>
      Arr.map(Str.split(ids, ", "), (id) => line({ scope, role, category }, id)),
    );
    const actual = Arr.map(version202701.checkpoints, (rule) => line(rule, rule.id));
    expect([...actual].sort()).toEqual([...expected].sort());
  });

  it("agrees with the table of the design document", () => {
    const rows = Arr.map(table, ([scope, role, category, ids]) => {
      const label = category === null ? "" : `, ${headlineCategoryLabels[category]}`;
      const names = Arr.map(Str.split(ids, ", "), (id) =>
        Str.startsWith("ia.")(id) ? `\`${id}\`` : id,
      );
      return `| \`${scope}\` | ${Str.replaceAll("_", " ")(role)}${label} | ${Arr.join(names, ", ")} |`;
    });
    const documented = Arr.filter(Str.split(design, "\n"), (text) =>
      /^\| `(page|origin|site)` \|/u.test(text),
    );
    expect(documented).toEqual(rows);
  });
});
