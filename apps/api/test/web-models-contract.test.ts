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
import { breakingChanges, checkSchema } from "../contract/webModelsCompatibility.ts";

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

  it("includes every internal Worker wire model in $defs", () => {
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
        "PageScanModel",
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
      ]),
    );
  });
});

describe("wire-model breaking-change compatibility checker", () => {
  const BaselineModel = Schema.Struct({
    id: Schema.String.check(Schema.isMaxLength(64)),
    status: Schema.Literals(["pending", "running", "completed"]),
    score: Schema.NullOr(Schema.Finite),
    count: Schema.Int,
    note: Schema.optionalKey(Schema.String),
  });

  it("detects a removed required field", () => {
    const Candidate = Schema.Struct({
      status: Schema.Literals(["pending", "running", "completed"]),
      score: Schema.NullOr(Schema.Finite),
      count: Schema.Int,
      note: Schema.optionalKey(Schema.String),
    });
    const findings = breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: Candidate }));
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "removed-required-field", path: "Model.id" }),
      ]),
    );
  });

  it("detects a required field made optional", () => {
    const Candidate = Schema.Struct({
      id: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
      status: Schema.Literals(["pending", "running", "completed"]),
      score: Schema.NullOr(Schema.Finite),
      count: Schema.Int,
      note: Schema.optionalKey(Schema.String),
    });
    const findings = breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: Candidate }));
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "removed-required-field", path: "Model.id" }),
      ]),
    );
  });

  it("detects a newly required field", () => {
    const Candidate = Schema.Struct({
      id: Schema.String.check(Schema.isMaxLength(64)),
      status: Schema.Literals(["pending", "running", "completed"]),
      score: Schema.NullOr(Schema.Finite),
      count: Schema.Int,
      note: Schema.optionalKey(Schema.String),
      addedRequired: Schema.Boolean,
    });
    const findings = breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: Candidate }));
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "newly-required-field", path: "Model.addedRequired" }),
      ]),
    );
  });

  it("detects a narrowed enum", () => {
    const Candidate = Schema.Struct({
      id: Schema.String.check(Schema.isMaxLength(64)),
      status: Schema.Literals(["pending", "running"]),
      score: Schema.NullOr(Schema.Finite),
      count: Schema.Int,
      note: Schema.optionalKey(Schema.String),
    });
    const findings = breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: Candidate }));
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "narrowed-enum", path: "Model.status" }),
      ]),
    );
  });

  it("detects a narrowed type (removing null or narrowing number to integer)", () => {
    const NonNullScore = Schema.Struct({
      id: Schema.String.check(Schema.isMaxLength(64)),
      status: Schema.Literals(["pending", "running", "completed"]),
      score: Schema.Finite,
      count: Schema.Int,
      note: Schema.optionalKey(Schema.String),
    });
    expect(
      breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: NonNullScore })),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "narrowed-type", path: "Model.score" }),
      ]),
    );

    const NarrowedNumber = Schema.Struct({
      id: Schema.String.check(Schema.isMaxLength(64)),
      status: Schema.Literals(["pending", "running", "completed"]),
      score: Schema.NullOr(Schema.Int),
      count: Schema.Int,
      note: Schema.optionalKey(Schema.String),
    });
    expect(
      breakingChanges(docOf({ Model: BaselineModel }), docOf({ Model: NarrowedNumber })),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "narrowed-type", path: "Model.score" }),
      ]),
    );
  });

  it("detects a removed model, removed optional property, and tightened constraint", () => {
    expect(breakingChanges(docOf({ Model: BaselineModel }), docOf({}))).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "removed-model", path: "Model" })]),
    );

    const TighterAndMissingOpt = Schema.Struct({
      id: Schema.String.check(Schema.isMaxLength(32)),
      status: Schema.Literals(["pending", "running", "completed"]),
      score: Schema.NullOr(Schema.Finite),
      count: Schema.Int,
    });
    const findings = breakingChanges(
      docOf({ Model: BaselineModel }),
      docOf({ Model: TighterAndMissingOpt }),
    );
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "narrowed-constraint", path: "Model.id" }),
        expect.objectContaining({ kind: "removed-property", path: "Model.note" }),
      ]),
    );
  });

  it("detects a removed discriminated union branch", () => {
    const BaseUnion = Schema.Union([
      Schema.TaggedStruct("Ready", { value: Schema.Int }),
      Schema.TaggedStruct("Empty", {}),
    ]);
    const NextUnion = Schema.Union([Schema.TaggedStruct("Ready", { value: Schema.Int })]);
    const findings = checkSchema("Result", jsonSchemaOf(BaseUnion), jsonSchemaOf(NextUnion));
    expect(findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "incompatible-union-branch", path: "Result[_tag=Empty]" }),
      ]),
    );
  });

  it("allows backward-compatible additions and widenings", () => {
    const Compatible = Schema.Struct({
      id: Schema.String.check(Schema.isMaxLength(128)),
      status: Schema.Literals(["pending", "running", "completed", "archived"]),
      score: Schema.NullOr(Schema.Finite),
      count: Schema.Finite,
      note: Schema.optionalKey(Schema.String),
      extra: Schema.optionalKey(Schema.Boolean),
    });
    const findings = breakingChanges(
      docOf({ Model: BaselineModel }),
      docOf({ Model: Compatible, ExtraModel: Schema.Struct({ ok: Schema.Boolean }) }),
    );
    expect(findings).toEqual([]);
  });
});
