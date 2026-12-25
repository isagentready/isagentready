import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  type JsonSchema,
  type JsonSchemaValue,
  jsonSchemaOf,
} from "@isagentready/report/json-schema";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import { webModelsDocument } from "../contract/webModels.ts";
import {
  breakingChanges,
  checkSchema,
  compareBreakingChanges,
} from "../contract/webModelsCompatibility.ts";

const decodeSnapshot = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

const docOf = (models: Readonly<Record<string, Schema.Top>>): JsonSchema => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $defs: Rec.map(models, jsonSchemaOf),
});

const isJsonSchema = (value: JsonSchemaValue | undefined): value is JsonSchema =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

describe("internal Worker wire-model contract", () => {
  it.effect("matches the committed apps/api/contract/web-models.json snapshot with no drift", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const snapshotPath = path.resolve(import.meta.dirname, "../contract/web-models.json");
      const committed = yield* Effect.flatMap(fs.readFileString(snapshotPath), decodeSnapshot);
      const live = webModelsDocument();
      expect(live).toEqual(committed);
      expect(breakingChanges(live, live)).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("includes every schema-based internal Worker wire model in $defs", () => {
    const live = webModelsDocument();
    const defs = live["$defs"];
    expect(typeof defs).toBe("object");
    expect(defs).not.toBeNull();
    const names = isJsonSchema(defs) ? Rec.keys(defs) : [];
    expect(names).toEqual(
      expect.arrayContaining([
        "ScanPageModel",
        "ScanState",
        "ScanTargetCheck",
        "ReportRequestOutcome",
        "ScanExport",
        "ScannedDomains",
        "PageScanModel",
        "PageScanExport",
        "RankingsView",
        "UnrankedView",
        "HomeView",
        "CompareView",
        "BenchmarkView",
        "MonitoringViewAnswer",
        "MonitoringActionRequest",
        "MonitoringActionAnswer",
        "MonitoringLinkAnswer",
        "MonitoringLegacyAnswer",
        "MonitoringOutcomeImportKind",
        "SiteAuditOffer",
        "SiteAuditOrderView",
        "RobotsReply",
        "LlmsReply",
        "StructuredDataReply",
      ]),
    );
  });
});

describe("wire-model bidirectional breaking-change compatibility checker", () => {
  const BaselineModel = Schema.Struct({
    id: Schema.String.check(Schema.isMaxLength(64)),
    code: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/)),
    status: Schema.Literals(["pending", "running", "completed"]),
    label: Schema.String,
    score: Schema.NullOr(Schema.Finite),
    count: Schema.Int,
    note: Schema.optionalKey(Schema.String),
  });

  it("detects a removed required field and a required field made optional", () => {
    const RemovedId = Schema.Struct({
      code: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/)),
      status: Schema.Literals(["pending", "running", "completed"]),
      label: Schema.String,
      score: Schema.NullOr(Schema.Finite),
      count: Schema.Int,
      note: Schema.optionalKey(Schema.String),
    });
    expect(breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: RemovedId }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "removed-required-field", path: "Model.id" }),
      ]),
    );

    const OptionalId = Schema.Struct({
      id: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
      code: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/)),
      status: Schema.Literals(["pending", "running", "completed"]),
      label: Schema.String,
      score: Schema.NullOr(Schema.Finite),
      count: Schema.Int,
      note: Schema.optionalKey(Schema.String),
    });
    expect(breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: OptionalId }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "removed-required-field", path: "Model.id" }),
      ]),
    );
  });

  it("detects a newly required field", () => {
    const Candidate = Schema.Struct({
      ...BaselineModel.fields,
      addedRequired: Schema.Boolean,
    });
    expect(breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: Candidate }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "newly-required-field", path: "Model.addedRequired" }),
      ]),
    );
  });

  it("detects both narrowed and widened enums", () => {
    const Narrowed = Schema.Struct({
      ...BaselineModel.fields,
      status: Schema.Literals(["pending", "running"]),
    });
    expect(breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: Narrowed }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "narrowed-enum", path: "Model.status" }),
      ]),
    );

    const Widened = Schema.Struct({
      ...BaselineModel.fields,
      status: Schema.Literals(["pending", "running", "completed", "archived"]),
    });
    expect(breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: Widened }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "widened-enum", path: "Model.status" }),
      ]),
    );
  });

  it("detects narrowed types (removing null, Finite -> Int) and widened types (String -> NullOr(String), Int -> Finite)", () => {
    const NonNullScore = Schema.Struct({
      ...BaselineModel.fields,
      score: Schema.Finite,
    });
    expect(
      breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: NonNullScore })),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "narrowed-type", path: "Model.score" }),
      ]),
    );

    const NarrowedNumber = Schema.Struct({
      ...BaselineModel.fields,
      score: Schema.NullOr(Schema.Int),
    });
    expect(
      breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: NarrowedNumber })),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "narrowed-type", path: "Model.score" }),
      ]),
    );

    const NullableLabel = Schema.Struct({
      ...BaselineModel.fields,
      label: Schema.NullOr(Schema.String),
    });
    expect(
      breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: NullableLabel })),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "widened-type", path: "Model.label" }),
      ]),
    );

    const WidenedInt = Schema.Struct({
      ...BaselineModel.fields,
      count: Schema.Finite,
    });
    expect(breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: WidenedInt }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "widened-type", path: "Model.count" }),
      ]),
    );
  });

  it("detects tightened and loosened maxLength, changed pattern, and removed model", () => {
    expect(breakingChanges(docOf({ Model: BaselineModel }), docOf({}))).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "removed-model", path: "Model" })]),
    );

    const Tighter = Schema.Struct({
      ...BaselineModel.fields,
      id: Schema.String.check(Schema.isMaxLength(32)),
    });
    expect(breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: Tighter }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "narrowed-constraint", path: "Model.id" }),
      ]),
    );

    const LargerMaxLength = Schema.Struct({
      ...BaselineModel.fields,
      id: Schema.String.check(Schema.isMaxLength(128)),
    });
    expect(
      breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: LargerMaxLength })),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "widened-constraint", path: "Model.id" }),
      ]),
    );

    const ChangedPattern = Schema.Struct({
      ...BaselineModel.fields,
      code: Schema.String.check(Schema.isPattern(/^[A-Z0-9_]+$/)),
    });
    expect(
      breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: ChangedPattern })),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "changed-pattern", path: "Model.code" }),
      ]),
    );
  });

  it("detects both removed and added tagged union branches", () => {
    const BaseUnion = Schema.Union([
      Schema.TaggedStruct("Ready", { value: Schema.Int }),
      Schema.TaggedStruct("Empty", {}),
    ]);
    const RemovedBranch = Schema.Union([Schema.TaggedStruct("Ready", { value: Schema.Int })]);
    expect(checkSchema("Result", jsonSchemaOf(BaseUnion), jsonSchemaOf(RemovedBranch))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "incompatible-union-branch", path: "Result[_tag=Empty]" }),
      ]),
    );

    const AddedBranch = Schema.Union([
      Schema.TaggedStruct("Ready", { value: Schema.Int }),
      Schema.TaggedStruct("Empty", {}),
      Schema.TaggedStruct("Pending", {}),
    ]);
    expect(checkSchema("Result", jsonSchemaOf(BaseUnion), jsonSchemaOf(AddedBranch))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "added-union-branch", path: "Result[_tag=Pending]" }),
      ]),
    );
  });

  it("allows adding or removing an optional field and adding a new wire model", () => {
    const WithoutOptionalAndWithNewOptional = Schema.Struct({
      id: Schema.String.check(Schema.isMaxLength(64)),
      code: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/)),
      status: Schema.Literals(["pending", "running", "completed"]),
      label: Schema.String,
      score: Schema.NullOr(Schema.Finite),
      count: Schema.Int,
      extra: Schema.optionalKey(Schema.Boolean),
    });
    const findings = breakingChanges(
      docOf({ Model: BaselineModel }),
      docOf({
        Model: WithoutOptionalAndWithNewOptional,
        ExtraModel: Schema.Struct({ ok: Schema.Boolean }),
      }),
    );
    expect(findings).toEqual([]);
  });

  it("accepts a listed breaking change, handles post-merge entries, and rejects stale new entries", () => {
    const Widened = Schema.Struct({
      ...BaselineModel.fields,
      status: Schema.Literals(["pending", "running", "completed", "archived"]),
    });
    const findings = breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: Widened }));
    const expectedKey = 'widened-enum at Model.status: enum value "archived" is not accepted';
    const entry = {
      change: expectedKey,
      reason: "Coordinated rolling deploy after web Worker update",
    };

    // 1. PR with a listed breaking change passes; unlisted change fails.
    expect(compareBreakingChanges(findings, [entry], [])).toEqual({ unexpected: [], stale: [] });
    expect(compareBreakingChanges(findings, [], [])).toEqual({
      unexpected: [expectedKey],
      stale: [],
    });

    // 2. Post-merge on main (or another PR): change is already in base, entry is in base allowlist -> passes.
    expect(compareBreakingChanges([], [entry], [entry])).toEqual({ unexpected: [], stale: [] });

    // 3. New entry (not in base) that never occurs -> fails as stale.
    expect(compareBreakingChanges([], [entry], [])).toEqual({
      unexpected: [],
      stale: [expectedKey],
    });

    // 4. Later PR that removes the old entry from the allowlist -> passes.
    expect(compareBreakingChanges([], [], [entry])).toEqual({ unexpected: [], stale: [] });
  });
});
