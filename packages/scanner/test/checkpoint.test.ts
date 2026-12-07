/**
 * The result shapes accept each key that an Elixir checker sets on a
 * checkpoint or a category result. A search of the checker modules gave the
 * keys (see the comment on `Checkpoint`).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CategoryResult, type Checkpoint } from "../src/checkpoint.ts";

const everyCheckerKey: Checkpoint = {
  id: "5.13",
  name: "OAuth discovery",
  status: "skip",
  score: 0,
  max_score: 0,
  details: "Found %{url}",
  details_bindings: { url: "https://example.com", surface_evidence: ["auth"] },
  reason_code: "no_verified_api_endpoint",
  observed: { endpoint: null },
  evidence: { skip_reason: "no_verified_api_endpoint", records: [{ name: "a" }] },
  recommendation: "Publish %{path}",
  recommendation_bindings: { path: "/.well-known/oauth-authorization-server" },
  why: "Agents need it.",
  code_example: "{}",
  references: [{ title: "RFC 8414", url: "https://www.rfc-editor.org/rfc/rfc8414" }],
};

describe("Checkpoint", () => {
  it.effect("keeps every key that an Elixir checker sets", () =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeEffect(CategoryResult)({
        category: "security",
        score: 0,
        max_score: 1,
        checkpoints: [everyCheckerKey],
        weight: 0.15,
      });
      expect(decoded.checkpoints[0]).toEqual(everyCheckerKey);
    }),
  );
});
