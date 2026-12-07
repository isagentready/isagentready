/**
 * Compares `parseTarget` with `Isagentready.Tools.Target.parse/1` on
 * generated inputs. `test/reference/target.exs` writes the reference file.
 */
import { describe, expect, it } from "@effect/vitest";
import { globallyRoutable } from "@isagentready/outbound-transport/address-policy";
import { parseAddress } from "@isagentready/outbound-transport/ip-address";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { parseTarget, type Target } from "../src/Target.ts";

const Expected = Schema.Union([
  Schema.Literals(["invalid", "raise"]),
  Schema.Struct({
    url: Schema.String,
    origin: Schema.String,
    host: Schema.String,
    domain: Schema.String,
    path: Schema.NullOr(Schema.String),
  }),
]);

const texts = import.meta.glob<string>("./fixtures/target-reference.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const reference = await Effect.runPromise(
  Schema.decodeUnknownEffect(
    Schema.fromJsonString(Schema.Array(Schema.Struct({ input: Schema.String, output: Expected }))),
  )(texts["./fixtures/target-reference.json"]),
);

/**
 * Elixir accepts a private IP literal when an earlier check of
 * `Fetcher.validate_url/1` fails first: credentials, a bad port, or a path
 * that the strict `URI.new/1` refuses. It also checks only hosts of digits,
 * dots and colons. The port refuses every private literal.
 */
const privateLiteralTarget = (output: typeof Expected.Type): boolean => {
  if (typeof output === "string") {
    return false;
  }
  const address = parseAddress(Str.replace(output.host, /^\[|\]$/g, ""));
  return address !== undefined && !globallyRoutable(address);
};

const answer = (target: Target | "invalid"): string =>
  target === "invalid"
    ? "invalid"
    : `${target.url} ${target.origin} ${target.host} ${target.domain} ${target.path ?? "null"}`;

describe("parseTarget against the Elixir reference", () => {
  it.effect("gives the Elixir answer for every generated input", () =>
    Effect.gen(function* () {
      const differences: Array<unknown> = [];
      for (const { input, output } of reference) {
        const actual = yield* Effect.match(parseTarget(input), {
          onFailure: (): "invalid" => "invalid",
          onSuccess: (target) => target,
        });
        const expected = output === "raise" || privateLiteralTarget(output) ? "invalid" : output;
        if (!Equal.equals(answer(actual), answer(expected))) {
          differences.push({ input, expected, actual });
        }
      }
      expect(differences).toEqual([]);
      expect(reference.length).toBeGreaterThan(3000);
      expect(Arr.filter(reference, ({ output }) => privateLiteralTarget(output))).toHaveLength(387);
    }),
  );
});
