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
import aiCatalogCheckpoint from "../../../../../priv/methodology/checkpoints/ia.ai-catalog.json" with { type: "json" };
import mcpDiscoveryCheckpoint from "../../../../../priv/methodology/checkpoints/ia.mcp-discovery.json" with { type: "json" };
import mcpCardCheckpoint from "../../../../../priv/methodology/checkpoints/ia.mcp-server-card.json" with { type: "json" };
import { a2aModule } from "../../../src/checkers/agent-protocols/a2a.ts";
import { aiCatalog } from "../../../src/checkers/agent-protocols/ai-catalog.ts";
import {
  discoverCatalogCard,
  discoveredQuality,
} from "../../../src/checkers/agent-protocols/mcp.ts";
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

/** The URL that the verify command of a checkpoint fetches, for example.com. */
const verifiedUrl = (command: string): string =>
  Str.replace(
    "{domain}",
    "example.com",
  )(
    Option.getOrElse(
      Option.flatMapNullishOr(Str.match(/https:\/\/\{domain\}\S*/)(command), (found) => found[0]),
      () => "",
    ),
  );

const jsonAt = (location: string, body: JsonValue) => ({
  [location]: {
    status: 200,
    headers: { "content-type": "application/json" },
    final_url: location,
    body,
  },
});

/** The MCP server card of a checkpoint example, at the URL of its verify command. */
const discoveredCard = (checkpoint: {
  readonly fix: { readonly steps: ReadonlyArray<{ readonly code_example: string | null }> };
  readonly verify: { readonly command: string };
}) => {
  const location = verifiedUrl(checkpoint.verify.command);
  const card = parsed(exampleOf(checkpoint.fix.steps));
  return discoverCatalogCard(baseUrl, "example.com", []).pipe(
    Effect.provide(
      makeStubFetcher({ json: { [location]: card }, jsonResponse: jsonAt(location, card) }).layer,
    ),
  );
};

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

  it.effect("the MCP discovery example passes 4.4 at the location of its verify command", () =>
    Effect.gen(function* () {
      const card = yield* discoveredCard(mcpDiscoveryCheckpoint);
      expect(card.checkpoint).toMatchObject({ status: "pass", score: 10 });
    }),
  );

  it.effect("the MCP server card example passes 4.4 and 4.18", () =>
    Effect.gen(function* () {
      const card = yield* discoveredCard(mcpCardCheckpoint);
      expect(card.checkpoint).toMatchObject({ status: "pass", score: 10 });
      expect(discoveredQuality(card, "known_scheme")).toMatchObject({ status: "pass", score: 15 });
    }),
  );

  it.effect("the AI Catalog example passes 4.21", () =>
    Effect.gen(function* () {
      const location = "https://example.com/.well-known/ai-catalog.json";
      const checkpoint = yield* aiCatalog
        .check(
          baseUrl,
          { link: '</.well-known/ai-catalog.json>; rel="ai-catalog"' },
          '<html><head><link rel="ai-catalog" href="/.well-known/ai-catalog.json"></head></html>',
          baseUrl,
        )
        .pipe(
          Effect.provide(
            makeStubFetcher({
              jsonResponse: jsonAt(location, parsed(exampleOf(aiCatalogCheckpoint.fix.steps))),
            }).layer,
          ),
        );
      expect(checkpoint).toMatchObject({ status: "pass" });
    }),
  );
});
