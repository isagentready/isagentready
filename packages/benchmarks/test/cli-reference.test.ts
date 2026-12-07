/**
 * Compares the argument parsing with the Mix tasks `isagentready.benchmark.create`
 * and `isagentready.benchmark.publish`. `test/reference/cli.exs` writes the reference.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { parseCreateArguments, parsePublishArguments } from "../src/Cli.ts";

const Problem = Schema.Struct({ error: Schema.String });

const Case = <A extends Schema.Top>(ok: A) =>
  Schema.Struct({
    args: Schema.Array(Schema.String),
    output: Schema.Union([Schema.Struct({ ok }), Problem]),
  });

const Reference = Schema.Struct({
  create: Schema.Array(
    Case(
      Schema.Struct({
        version: Schema.String,
        cohortVersion: Schema.String,
        methodologyVersion: Schema.String,
        profile: Schema.String,
        analysisVersion: Schema.String,
        intendedRescanAt: Schema.Int,
      }),
    ),
  ),
  publish: Schema.Array(Case(Schema.Struct({ version: Schema.String, confirmed: Schema.Boolean }))),
});

const texts = import.meta.glob<string>("./fixtures/cli-reference.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const reference = await Effect.runPromise(
  Schema.decodeUnknownEffect(Schema.fromJsonString(Reference))(
    texts["./fixtures/cli-reference.json"],
  ),
);

const outcome = <A, E extends { readonly problem: string }>(
  effect: Effect.Effect<A, E>,
): { readonly ok: A } | { readonly error: string } =>
  Result.match(Effect.runSync(Effect.result(effect)), {
    onSuccess: (ok) => ({ ok }),
    onFailure: (error) => ({ error: error.problem }),
  });

describe("the command line arguments against the Mix tasks", () => {
  it("parses every create argument list as the Mix task does", () => {
    for (const entry of reference.create) {
      expect(outcome(parseCreateArguments(entry.args)), Arr.join(entry.args, " ")).toStrictEqual(
        entry.output,
      );
    }
  });

  it("parses every publish argument list as the Mix task does", () => {
    for (const entry of reference.publish) {
      expect(outcome(parsePublishArguments(entry.args)), Arr.join(entry.args, " ")).toStrictEqual(
        entry.output,
      );
    }
  });
});
