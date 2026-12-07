/**
 * Compares the pure tool rules with the Elixir tools on synthetic inputs.
 * `test/reference/tools.exs` writes the reference file.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { validate } from "../src/internal/StructuredData.ts";
import { draftSections, render } from "../src/LlmsTxtGenerator.ts";
import { normalizePath } from "../src/RobotsTester.ts";

const Reference = Schema.Struct({
  json: Schema.Array(
    Schema.Struct({
      input: Schema.String,
      status: Schema.String,
      line: Schema.NullOr(Schema.Int),
      column: Schema.NullOr(Schema.Int),
    }),
  ),
  paths: Schema.Array(Schema.Struct({ input: Schema.String, output: Schema.String })),
  renders: Schema.Array(Schema.Struct({ space: Schema.String, output: Schema.String })),
  sections: Schema.Array(
    Schema.Struct({ urls: Schema.Array(Schema.String), output: Schema.String }),
  ),
});

const texts = import.meta.glob<string>("./fixtures/tools-reference.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const reference = await Effect.runPromise(
  Schema.decodeUnknownEffect(Schema.fromJsonString(Reference))(
    texts["./fixtures/tools-reference.json"],
  ),
);

describe("the tools against the Elixir reference", () => {
  it("gives the line and the column of each parse error", () => {
    const actual = Arr.map(reference.json, ({ input }) => {
      const block = validate(input).blocks[0];
      return [input, block?.status, block?.error?.line ?? null, block?.error?.column ?? null];
    });
    const expected = Arr.map(reference.json, ({ input, status, line, column }) => [
      input,
      status,
      line,
      column,
    ]);
    expect(actual).toEqual(expected);
    expect(reference.json).toHaveLength(36);
  });

  it("normalizes each path", () => {
    expect(Arr.map(reference.paths, ({ input }) => normalizePath(input))).toEqual(
      Arr.map(reference.paths, ({ output }) => output),
    );
  });

  it("keeps or folds each kind of space in the rendered fields", () => {
    expect(
      Arr.map(reference.renders, ({ space }) =>
        Effect.runSync(
          render({
            name: `A${space}B${space}`,
            summary: `${space}x${space}`,
            details: `${space}d${space}`,
          }),
        ),
      ),
    ).toEqual(Arr.map(reference.renders, ({ output }) => output));
  });

  it("drafts each set of sections", () => {
    expect(Arr.map(reference.sections, ({ urls }) => draftSections(urls, "Pages"))).toEqual(
      Arr.map(reference.sections, ({ output }) => output),
    );
  });
});
