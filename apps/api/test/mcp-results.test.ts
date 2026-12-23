/** The compact MCP text of a report that is too long for the full text. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { toolJson } from "../src/mcp/results.ts";

/** The limit of the MCP text in UTF-8 bytes. */
const MAX_TEXT_BYTES = 32_768;

const ToolText = Schema.Struct({
  content: Schema.Tuple([Schema.Struct({ type: Schema.Literal("text"), text: Schema.String })]),
});
const Issues = Schema.Struct({ issues: Schema.Array(Schema.Unknown) });

const decodeTool = Schema.decodeUnknownEffect(ToolText);
const decodeText = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** The size and the JSON value of the MCP text of a tool answer. */
const textOf = (value: unknown) =>
  Effect.gen(function* () {
    const { text } = (yield* decodeTool(toolJson(value))).content[0];
    return { text, bytes: new TextEncoder().encode(text).length, json: yield* decodeText(text) };
  });

/** Each letter is 2 bytes in UTF-8, so a limit in characters gives a text that is too long. */
const longText = Str.repeat(500)("é");

const issues = (count: number): ReadonlyArray<{ readonly id: string; readonly summary: string }> =>
  Arr.makeBy(count, (index) => ({ id: `issue-${index}`, summary: longText }));

describe("the compact MCP text of a report", () => {
  it.effect("tells that a failed check does not apply to the site", () =>
    Effect.gen(function* () {
      const kept = { id: "4.5", status: "fail", applicable: false };
      // The full text of the report is longer than the limit of the MCP text.
      const check = { ...kept, details: Str.repeat(40_000)("a") };
      const sections = (checkpoint: unknown) => ({
        categories: [{ id: "x", checkpoints: [checkpoint] }],
      });
      const withPanels = (checkpoint: unknown) => ({
        ...sections(checkpoint),
        panels: [{ id: "y", checkpoints: [checkpoint] }],
      });
      // A report of an old contract has no panels.
      for (const report of [sections, withPanels]) {
        const { json, text } = yield* textOf({ issues: [], ...report(check) });
        expect(json).toEqual({
          ...report(kept),
          issues: [],
          compacted: true,
          original_bytes: expect.any(Number),
          hint: expect.any(String),
        });
        // The keys have a fixed order.
        expect(text).toContain('"checkpoints":[{"applicable":false,"id":"4.5","status":"fail"}]');
      }
    }),
  );

  it.effect("keeps the access gate and all issues when the sections do not fit", () =>
    Effect.gen(function* () {
      const kept = {
        domain: "example.com",
        overall_score: 40,
        access_gate: { status: "blocked" },
        access_blockers: ["robots"],
        issues: issues(20),
      };
      const { bytes, json } = yield* textOf({
        ...kept,
        categories: Arr.makeBy(20, (index) => ({ id: `category-${index}`, label: longText })),
      });
      expect(bytes).toBeLessThanOrEqual(MAX_TEXT_BYTES);
      expect(json).toEqual({
        ...kept,
        compacted: true,
        original_bytes: expect.any(Number),
        hint: expect.stringContaining("get_checkpoint"),
      });
    }),
  );

  it.effect("keeps the first issues that fit, and gives the number of all issues", () =>
    Effect.gen(function* () {
      const all = issues(100);
      const { bytes, json } = yield* textOf({ domain: "example.com", issues: all, categories: [] });
      // An issue is about 1 kB: the text has no space for one more.
      expect(bytes).toBeLessThanOrEqual(MAX_TEXT_BYTES);
      expect(bytes).toBeGreaterThan(MAX_TEXT_BYTES - 1_100);
      expect(json).toMatchObject({ compacted: true, truncated: true, total_issues: 100 });
      const kept = (yield* Schema.decodeUnknownEffect(Issues)(json)).issues;
      expect(kept).toEqual(Arr.take(all, kept.length));
    }),
  );

  it.effect("gives a summary for a long value that is not a report", () =>
    Effect.gen(function* () {
      const { bytes, json } = yield* textOf({
        domain: "example.com",
        total: 100,
        entries: issues(100),
      });
      expect(bytes).toBeLessThanOrEqual(MAX_TEXT_BYTES);
      expect(json).toEqual({
        domain: "example.com",
        total: 100,
        truncated: true,
        original_bytes: expect.any(Number),
        hint: expect.stringContaining("structuredContent"),
      });
    }),
  );
});
