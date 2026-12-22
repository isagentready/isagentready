/**
 * A site owner who copies the fix example of a checkpoint must get a pass
 * from the same checkpoint. Placeholders of the example (a digest) get a
 * valid value first.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import a2aCard from "../../../../../priv/methodology/checkpoints/ia.a2a-agent-card.json" with { type: "json" };
import skillsIndex from "../../../../../priv/methodology/checkpoints/ia.agent-skills-index.json" with { type: "json" };
import { a2aModule } from "../../../src/checkers/agent-protocols/a2a.ts";
import { checkSkills } from "../../../src/checkers/agent-protocols/skills.ts";
import { decodeJson, type JsonValue } from "../../../src/json.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";
import { repeat } from "../../support/text.ts";
import { baseUrl, mockFetcher } from "./case.ts";

const exampleOf = (steps: ReadonlyArray<{ readonly code_example: string | null }>): string =>
  Arr.findFirst(steps, (step) => step.code_example !== null).pipe(
    Option.flatMapNullishOr((step) => step.code_example),
    Option.getOrElse(() => ""),
  );

const parsed = (text: string): JsonValue => Result.getOrThrow(decodeJson(text));

describe("fix examples of the catalog", () => {
  it.effect("the A2A Agent Card example passes 4.3", () =>
    Effect.gen(function* () {
      const card = parsed(exampleOf(a2aCard.fix.steps));
      const result = yield* a2aModule
        .check(baseUrl, "example.com")
        .pipe(
          Effect.provide(
            mockFetcher({ json: { "https://example.com/.well-known/agent-card.json": card } })
              .layer,
          ),
        );
      expect(result.checkpoint).toMatchObject({ status: "pass", score: 25 });
    }),
  );

  it.effect("the Agent Skills index example passes 4.11", () =>
    Effect.gen(function* () {
      const text = Str.replace(
        exampleOf(skillsIndex.fix.steps),
        "sha256:<64 hex>",
        `sha256:${repeat("a", 64)}`,
      );
      const checkpoint = yield* checkSkills("https://example.com").pipe(
        Effect.provide(
          makeStubFetcher({
            json: { "https://example.com/.well-known/agent-skills/index.json": parsed(text) },
          }).layer,
        ),
      );
      expect(checkpoint).toMatchObject({ status: "pass", score: 10 });
    }),
  );
});
