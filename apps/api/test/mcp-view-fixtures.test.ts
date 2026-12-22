/**
 * The recorded tool results of `packages/mcp-app`. That package cannot import
 * the Worker, so its tests and its fake host read this file. The test compares
 * the fields and their types, not the texts: a new message or checkpoint needs
 * no new recording, a new field does. To record again:
 *
 *     pnpm --filter @isagentready/api exec vp test run test/mcp-view-fixtures.test.ts -u
 */
import { expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import { fileURLToPath } from "node:url";
import recorded from "../../../packages/mcp-app/test/fixtures/tool-results.json?raw";
import { type Fields, fieldsOf, jsonOf, parseJson, viewFixtures } from "./support/mcp-views.ts";

const FILE = fileURLToPath(
  new URL("../../../packages/mcp-app/test/fixtures/tool-results.json", import.meta.url),
);

/** Each path of `value` with its type, also of an empty list or object. Items share one path. */
const shapeOf = (value: unknown, path = ""): ReadonlyArray<string> => {
  if (Arr.isArray(value)) {
    return [`${path}: list`, ...Arr.flatMap(value, (item: unknown) => shapeOf(item, `${path}[]`))];
  }
  return typeof value === "object" && value !== null
    ? [
        `${path}: object`,
        ...Arr.flatMap(Record.toEntries(fieldsOf(value)), ([key, item]) =>
          shapeOf(item, `${path}.${key}`),
        ),
      ]
    : [`${path}: ${value === null ? "null" : typeof value}`];
};

const shape = (value: unknown): ReadonlyArray<string> =>
  Arr.sort(Arr.dedupe(shapeOf(value)), Order.String);

/** The text of a structured result is the same JSON, so the recording leaves it out. */
const withoutCopy = (result: Fields): Fields =>
  "structuredContent" in result ? { ...result, content: [] } : result;

it("the shape shows a removed field that held an empty list or object", () => {
  expect(shape({ a: 1, issues: [], gate: {} })).not.toEqual(shape({ a: 1, gate: {} }));
  expect(shape({ a: 1, issues: [], gate: {} })).not.toEqual(shape({ a: 1, issues: [] }));
});

it.live("the recorded tool results of the views have the fields of the current results", () =>
  Effect.gen(function* () {
    const { results } = yield* Effect.orDie(viewFixtures);
    const current = Arr.map(
      Record.toEntries(results),
      ([name, result]) => [name, withoutCopy(result)] as const,
    );
    const lines = Arr.map(current, ([name, result]) => `"${name}": ${jsonOf(result)}`);
    const sameShape =
      jsonOf(shape(parseJson(recorded))) === jsonOf(shape(Record.fromEntries(current)));
    const expected = sameShape ? recorded : `{\n${Arr.join(lines, ",\n")}\n}\n`;
    yield* Effect.promise(() => expect(expected).toMatchFileSnapshot(FILE));
  }),
);
