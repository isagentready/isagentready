/**
 * The data of methodology `2027-01` against its decision list
 * (docs/architecture/methodology-2027-01.md). The decision list is the
 * authority for each value: a change on one side only fails here.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import decisions from "../../../docs/architecture/methodology-2027-01.md?raw";
import { categoryPrefixes } from "../src/checkpoint.ts";
import type { CheckpointRole, VersionCheckpoint } from "../src/headline-scoring.ts";
import {
  headlineCategoryLabels,
  retired202701,
  version202701,
} from "../src/methodology-2027-01.ts";

/** One row of a table of the decision list, with the title of its section. */
interface DecisionRow {
  readonly section: string;
  readonly cells: ReadonlyArray<string>;
}

/** The title of a decision section (`### 1.3 Access and discovery ...`), `""` for another heading, `null` for a line that is no heading. */
const sectionTitle = (line: string): string | null => {
  if (!Str.startsWith(line, "#")) {
    return null;
  }
  const match = /^### 1\.\d+ (.+)$/.exec(line);
  return match === null ? "" : (match[1] ?? "");
};

const cellsOf = (line: string): ReadonlyArray<string> =>
  Arr.map(Arr.drop(Arr.dropRight(Str.split(line, "|"), 1), 1), Str.trim);

const decisionRows: ReadonlyArray<DecisionRow> = Arr.reduce(
  Str.split(decisions, "\n"),
  { section: "", rows: Arr.empty<DecisionRow>() },
  (state, line) => {
    const title = sectionTitle(line);
    if (title !== null) {
      return { section: title, rows: state.rows };
    }
    const cells = cellsOf(line);
    const isRow =
      Str.startsWith(line, "| ") &&
      !Str.startsWith(line, "| ---") &&
      cells[0] !== "Id" &&
      cells[0] !== "#";
    return isRow
      ? { section: state.section, rows: Arr.append(state.rows, { section: state.section, cells }) }
      : state;
  },
).rows;

const rowsOf = (prefix: string): ReadonlyArray<DecisionRow> =>
  Arr.filter(decisionRows, (row) => Str.startsWith(row.section, prefix));

const unquoted = (cell: string): string => Str.replaceAll(cell, "`", "");

const checkpointIds = (text: string): ReadonlyArray<string> =>
  Arr.map(Array.from(Str.matchAll(text, /\b(?:te\.\d+|\d\.\d+)\b/g)), (match) => match[0]);

/** `4.12 to 4.15, 4.27` gives each id of the range and the list. */
const expandedIds = (cell: string): ReadonlyArray<string> => {
  const range = /^(\d)\.(\d+) to \1\.(\d+)(.*)$/.exec(cell);
  if (range === null) {
    return [unquoted(cell)];
  }
  const [, major = "", first = "0", last = "0", rest = ""] = range;
  return [
    ...Arr.map(Arr.range(Number(first), Number(last)), (minor) => `${major}.${minor}`),
    ...checkpointIds(rest),
  ];
};

/** The legacy ids of a row: the merged ids, the id it moved from, or its own id. */
const legacyIdsOf = (id: string, fate: string): ReadonlyArray<string> => {
  if (Str.includes(fate, "merged from")) {
    return checkpointIds(fate);
  }
  const moved = Str.includes(fate, "moved from") ? checkpointIds(fate) : [];
  return [...moved, id];
};

/** The surfaces of an applicability cell: `api` or `mcp`, then `auth`. */
const requiresOf = (cell: string): ReadonlyArray<ReadonlyArray<string>> => {
  const surfaces = Arr.map(Array.from(Str.matchAll(cell, /`(api|mcp|auth)`/g)), (m) => m[1] ?? "");
  const interfaces = Arr.filter(surfaces, (surface) => surface !== "auth");
  return [
    ...(interfaces.length > 0 ? [interfaces] : []),
    ...(Arr.contains(surfaces, "auth") ? [["auth"]] : []),
  ];
};

/** A checkpoint as the decision list states it. `stableId` is `null` where the list names no stable id. */
type DecidedCheckpoint = Omit<VersionCheckpoint, "evidence" | "scope" | "stableId"> & {
  readonly stableId: string | null;
};

const decided = (
  id: string,
  stableCell: string,
  role: CheckpointRole,
  fields: Partial<Pick<DecidedCheckpoint, "category" | "points" | "requires" | "legacyIds">>,
): DecidedCheckpoint => ({
  id,
  stableId: Str.startsWith(stableCell, "`") ? unquoted(stableCell) : null,
  legacyIds: fields.legacyIds ?? [id],
  role,
  category: fields.category ?? null,
  points: fields.points ?? null,
  requires: fields.requires ?? [],
});

const headlineCategoryOf = (section: string) =>
  Arr.findFirst(version202701.categories, (category) =>
    Str.startsWith(section, `${headlineCategoryLabels[category.id]} (headline`),
  );

const partRoles: Readonly<Record<string, CheckpointRole>> = {
  informational: "informational",
  hygiene: "hygiene",
  "usage preferences": "usage_preference",
};

const decidedCheckpoints: ReadonlyArray<DecidedCheckpoint> = [
  ...Arr.map(rowsOf("Access gate"), ({ cells: [id = "", stable = ""] }) =>
    decided(id, stable, "gate", {}),
  ),
  ...Arr.flatMap(
    decisionRows,
    ({ section, cells: [cell = "", stable = "", fate = "", points = "", applies = ""] }) => {
      const category = headlineCategoryOf(section);
      if (category._tag === "None" || !/^\d+$/.test(points)) {
        return [];
      }
      const id = unquoted(cell);
      return [
        decided(id, stable, "headline", {
          category: category.value.id,
          points: Number(points),
          requires: requiresOf(applies),
          legacyIds: legacyIdsOf(id, fate),
        }),
      ];
    },
  ),
  ...Arr.map(
    rowsOf("Bonus"),
    ({ cells: [id = "", stable = "", fate = "", points = "", applies = ""] }) =>
      decided(id, stable, "bonus", {
        points: Number(points),
        requires: requiresOf(applies),
        legacyIds: legacyIdsOf(id, fate),
      }),
  ),
  ...Arr.flatMap(
    rowsOf("Informational"),
    ({ cells: [cell = "", stable = "", part = "", fate = ""] }) =>
      Arr.map(expandedIds(cell), (id) =>
        decided(id, stable, partRoles[part] ?? "headline", { legacyIds: legacyIdsOf(id, fate) }),
      ),
  ),
];

const stated = (checkpoint: VersionCheckpoint): DecidedCheckpoint => ({
  id: checkpoint.id,
  stableId: checkpoint.stableId,
  legacyIds: checkpoint.legacyIds,
  role: checkpoint.role,
  category: checkpoint.category,
  points: checkpoint.points,
  requires: checkpoint.requires,
});

describe("methodology 2027-01 against its decision list", () => {
  it("has each checkpoint of the decision list once", () => {
    const ids = Arr.map(decidedCheckpoints, (checkpoint) => checkpoint.id);
    expect(Arr.dedupe(ids)).toEqual(ids);
    expect(Arr.sort(ids, Str.Order)).toEqual(
      Arr.sort(
        Arr.map(version202701.checkpoints, (checkpoint) => checkpoint.id),
        Str.Order,
      ),
    );
  });

  it("gives each checkpoint the stable id, role, category, points, surfaces and legacy ids of the list", () => {
    for (const expected of decidedCheckpoints) {
      const checkpoint = Arr.findFirst(
        version202701.checkpoints,
        (rule) => rule.id === expected.id,
      );
      expect(checkpoint._tag === "Some" ? stated(checkpoint.value) : undefined).toStrictEqual(
        expected.stableId === null && checkpoint._tag === "Some"
          ? { ...expected, stableId: checkpoint.value.stableId }
          : expected,
      );
    }
  });

  // The decision list does not name each stable id (the commerce row names a range).
  // The report contract accepts only this pattern (`stableId` in packages/report/src/schema.ts).
  it("gives each checkpoint its own stable id of the report contract", () => {
    const stableIds = Arr.map(version202701.checkpoints, (checkpoint) => checkpoint.stableId);
    expect(Arr.filter(stableIds, (stableId) => !/^ia\.[a-z0-9-]+$/.test(stableId))).toEqual([]);
    expect(Arr.dedupe(stableIds)).toEqual(stableIds);
  });

  it("gives each headline category the weight of its section", () => {
    for (const category of version202701.categories) {
      const section = Arr.findFirst(decisionRows, (row) =>
        Str.startsWith(row.section, `${headlineCategoryLabels[category.id]} (headline, weight `),
      );
      const weight = /\(headline, weight (\d+)/.exec(
        section._tag === "Some" ? section.value.section : "",
      );
      expect(Number(weight?.[1])).toBe(category.weight);
    }
  });

  it("retires the ids of the list, with the stable id that replaces each one", () => {
    const stableIdOf = (cell: string): string | null => {
      if (cell === "none") {
        return null;
      }
      const [first = ""] = checkpointIds(cell);
      const named = Arr.findFirst(version202701.checkpoints, (rule) => rule.id === first);
      return named._tag === "Some" ? named.value.stableId : unquoted(cell);
    };
    const listed = Arr.map(
      rowsOf("Retired"),
      ({ cells: [id = "", , replacement = ""] }) => [id, stableIdOf(replacement)] as const,
    );
    const byId = Order.mapInput(Str.Order, (entry: readonly [string, string | null]) => entry[0]);
    expect(Arr.sort([...retired202701], byId)).toEqual(Arr.sort(listed, byId));
  });
});

describe("methodology 2027-01: the evidence category of a checkpoint", () => {
  const evidenceOf = (legacyId: string): string | undefined =>
    Str.startsWith(legacyId, "te.")
      ? "training_exposure"
      : Arr.findFirst(Rec.toEntries(categoryPrefixes), ([, prefix]) =>
          Str.startsWith(legacyId, `${prefix}.`),
        ).pipe((found) => (found._tag === "Some" ? found.value[0] : undefined));

  it("is the checker category of its id, or of each merged id", () => {
    for (const checkpoint of version202701.checkpoints) {
      const emitted = Str.startsWith(checkpoint.id, "ia.") ? checkpoint.legacyIds : [checkpoint.id];
      expect([checkpoint.id, ...Arr.map(emitted, evidenceOf)]).toEqual([
        checkpoint.id,
        ...Arr.map(emitted, () => checkpoint.evidence),
      ]);
    }
  });
});
