import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { checkSkills } from "../../../src/checkers/agent-protocols/skills.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { UnexpectedStatus } from "../../../src/fetch-errors.ts";
import type { JsonValue } from "../../../src/json.ts";
import { interpolateCheckpoint } from "../../../src/messages.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";
import { repeat } from "../../support/text.ts";

const base = "https://example.com";
const primary = "https://example.com/.well-known/agent-skills/index.json";
const fallback = "https://example.com/.well-known/skills/index.json";
const v020Schema =
  "https://raw.githubusercontent.com/cloudflare/agent-skills-discovery-rfc/main/schema/index.schema.json";
const validDigest = `sha256:${repeat("a", 64)}`;

const validSkill = {
  name: "search",
  type: "skill-md",
  description: "Search products",
  url: "https://example.com/.well-known/agent-skills/search/SKILL.md",
  digest: validDigest,
};

const run = (
  json: Readonly<Record<string, JsonValue | UnexpectedStatus>>,
): Effect.Effect<Checkpoint> =>
  checkSkills(base).pipe(Effect.provide(makeStubFetcher({ json }).layer));

const atPrimary = (document: JsonValue): Effect.Effect<Checkpoint> => run({ [primary]: document });

describe("Skills (4.11)", () => {
  it.effect("pass on v0.2.0 index with $schema, type=skill-md, and digest=sha256:{64-hex}", () =>
    Effect.gen(function* () {
      const checkpoint = yield* atPrimary({
        $schema: v020Schema,
        version: "0.2.0",
        skills: [validSkill],
      });

      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.score).toBe(10);
      expect(checkpoint.max_score).toBe(10);
      expect(checkpoint.details_bindings).toEqual({ url: primary, total: "1" });
      expect(checkpoint.recommendation).toBeNull();
      expect(checkpoint.code_example).toBeNull();
      expect(checkpoint.reason_code).toBeUndefined();
    }),
  );

  it.effect("pass when type is archive (v0.2.0 valid type)", () =>
    Effect.gen(function* () {
      const checkpoint = yield* atPrimary({
        $schema: v020Schema,
        skills: [{ ...validSkill, type: "archive", url: "https://example.com/bundle.tar.gz" }],
      });

      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.score).toBe(10);
    }),
  );

  it.effect("accepts an uppercase digest with a final newline, as PCRE does", () =>
    Effect.gen(function* () {
      const checkpoint = yield* atPrimary({
        $schema: v020Schema,
        skills: [{ ...validSkill, digest: `SHA256:${repeat("A", 64)}\n` }],
      });

      expect(checkpoint.status).toBe("pass");
    }),
  );

  for (const [label, skill] of [
    ["type is invalid (not skill-md or archive)", { ...validSkill, type: "tool" }],
    ["digest is missing the sha256: prefix", { ...validSkill, digest: repeat("a", 64) }],
    ["digest has 63 hex characters", { ...validSkill, digest: `sha256:${repeat("a", 63)}` }],
    ["digest field is absent entirely", { ...validSkill, digest: undefined }],
    ["the description is blank", { ...validSkill, description: " " }],
  ] as const) {
    it.effect(`partial under strict v0.2.0 when ${label}`, () =>
      Effect.gen(function* () {
        const { digest, ...rest } = skill;
        const checkpoint = yield* atPrimary({
          $schema: v020Schema,
          skills: [digest === undefined ? rest : { ...rest, digest }],
        });

        expect(checkpoint.status).toBe("partial");
        expect(checkpoint.score).toBe(5);
        expect(checkpoint.reason_code).toBe("skills_index_invalid_entries");
        expect(checkpoint.observed).toEqual({ url: primary, total: 1, valid: 0 });
      }),
    );
  }

  it.effect("partial when $schema is absent but entries match v0.2.0 shape", () =>
    Effect.gen(function* () {
      const checkpoint = yield* atPrimary({ skills: [validSkill] });

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(5);
      expect(checkpoint.reason_code).toBe("skills_index_schema_missing");
      expect(checkpoint.observed).toEqual({ url: primary, total: 1, schema: null });
      expect(checkpoint.details).toBe(
        "Agent Skills index at %{url} has %{total} v0.2.0-shaped skill(s) but no top-level $schema. Add the canonical $schema (cloudflare/agent-skills-discovery-rfc index.schema.json) for full credit.",
      );
      expect(interpolateCheckpoint(checkpoint).details).toContain("$schema");
      expect(checkpoint.recommendation).toBe(
        `Add top-level "$schema": "${v020Schema}" so the index is recognized as v0.2.0.`,
      );
    }),
  );

  it.effect("binds a non-canonical $schema of the site and never puts it into the message", () =>
    Effect.gen(function* () {
      const schema = "https://example.org/%{url}/schema.json";
      const checkpoint = yield* atPrimary({ $schema: schema, skills: [validSkill] });

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.details).not.toContain("example.org");
      expect(checkpoint.details_bindings).toEqual({
        url: primary,
        total: "1",
        schema_note: `non-canonical $schema (${schema})`,
      });
      expect(interpolateCheckpoint(checkpoint).details).toBe(
        `Agent Skills index at ${primary} has 1 v0.2.0-shaped skill(s) but non-canonical $schema (${schema}). Add the canonical $schema (cloudflare/agent-skills-discovery-rfc index.schema.json) for full credit.`,
      );
    }),
  );

  it.effect("partial when index uses legacy v0.1.0 shape (sha256 instead of digest)", () =>
    Effect.gen(function* () {
      const checkpoint = yield* atPrimary({
        skills: [
          {
            name: "search",
            type: "tool",
            description: "Search products",
            url: "https://example.com/SKILL.md",
            sha256: "abc123",
          },
        ],
      });

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(5);
      expect(checkpoint.reason_code).toBe("skills_index_legacy_entries");
      expect(checkpoint.details_bindings).toEqual({
        url: primary,
        schema_note: "no top-level $schema",
      });
    }),
  );

  it.effect("prints a non-string $schema as Elixir prints it", () =>
    Effect.gen(function* () {
      for (const [schema, note] of [
        [5, "non-canonical $schema (5)"],
        [false, "non-canonical $schema (false)"],
        [["a", 98], "non-canonical $schema (ab)"],
      ] as const) {
        const checkpoint = yield* atPrimary({ $schema: schema, skills: [{ name: "x" }] });
        expect(checkpoint.details_bindings?.["schema_note"]).toBe(note);
      }
    }),
  );

  it.effect("dies on a $schema map, as the Elixir task raises", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(atPrimary({ $schema: { a: 1 }, skills: [validSkill] }));

      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it.effect("falls back to /.well-known/skills/index.json when the primary path is missing", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run({
        [primary]: new UnexpectedStatus({ status: 404 }),
        [fallback]: { $schema: v020Schema, skills: [validSkill] },
      });

      expect(checkpoint.status).toBe("pass");
      expect(checkpoint.score).toBe(10);
      expect(checkpoint.details_bindings).toEqual({ url: fallback, total: "1" });
    }),
  );

  it.effect("skips an empty object at the primary path", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run({
        [primary]: {},
        [fallback]: { $schema: v020Schema, skills: [validSkill] },
      });

      expect(checkpoint.status).toBe("pass");
    }),
  );

  it.effect("partial when some skills are missing required fields", () =>
    Effect.gen(function* () {
      const checkpoint = yield* atPrimary({
        $schema: v020Schema,
        skills: [validSkill, { name: "broken" }],
      });

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(5);
      expect(checkpoint.details_bindings).toEqual({ url: primary, total: "2", valid: "1" });
    }),
  );

  it.effect("partial with lenient counts when legacy entries are incomplete", () =>
    Effect.gen(function* () {
      const checkpoint = yield* atPrimary({
        $schema: "https://example.org/other.json",
        skills: [
          {
            name: "search",
            type: "tool",
            description: "Search products",
            url: "https://example.com/SKILL.md",
            sha256: "abc",
          },
          { name: "broken" },
        ],
      });

      expect(checkpoint.reason_code).toBe("skills_index_invalid_entries");
      expect(checkpoint.observed).toEqual({
        url: primary,
        total: 2,
        valid: 1,
        schema: "https://example.org/other.json",
      });
      expect(checkpoint.details_bindings).toMatchObject({
        valid: "1",
        schema_note: "non-canonical $schema (https://example.org/other.json)",
      });
    }),
  );

  it.effect("partial on an empty skills array, strict and legacy", () =>
    Effect.gen(function* () {
      const strict = yield* atPrimary({ $schema: v020Schema, skills: [] });
      const legacy = yield* atPrimary({ $schema: "x", skills: [] });

      expect(strict.reason_code).toBe("skills_index_empty");
      expect(strict.observed).toEqual({ url: primary, total: 0 });
      expect(legacy.reason_code).toBe("skills_index_empty");
      expect(legacy.observed).toEqual({ url: primary, total: 0, schema: "x" });
      expect(legacy.details_bindings).toEqual({ url: primary });
    }),
  );

  it.effect("partial when JSON is present but the skills array is missing", () =>
    Effect.gen(function* () {
      const checkpoint = yield* atPrimary({ version: "0.2.0" });

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(5);
      expect(checkpoint.reason_code).toBe("skills_index_skills_missing");
      expect(checkpoint.observed).toEqual({ url: primary });
      expect(checkpoint.details_bindings).toEqual({ url: primary });
    }),
  );

  it.effect("partial on the legacy files array", () =>
    Effect.gen(function* () {
      const checkpoint = yield* atPrimary({ files: [] });

      expect(checkpoint.reason_code).toBe("skills_index_legacy_files");
      expect(checkpoint.score).toBe(5);
    }),
  );

  it.effect("fail when no skills index is published", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run({});

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.score).toBe(0);
      expect(checkpoint.max_score).toBe(10);
      expect(checkpoint.reason_code).toBe("skills_index_missing");
      expect(checkpoint.observed).toEqual({
        paths: ["/.well-known/agent-skills/index.json", "/.well-known/skills/index.json"],
      });
    }),
  );

  describe("v0.2.0 schema URL detection", () => {
    for (const schema of [
      "https://agentskills.io/schema/index.json",
      "https://schemas.agentskills.io/index.schema.json",
    ]) {
      it.effect(`accepts ${schema} as v0.2.0`, () =>
        Effect.gen(function* () {
          const checkpoint = yield* atPrimary({ $schema: schema, skills: [validSkill] });

          expect(checkpoint.status).toBe("pass");
          expect(checkpoint.score).toBe(10);
        }),
      );
    }

    it.effect("treats unknown schema URL as legacy (partial credit)", () =>
      Effect.gen(function* () {
        const checkpoint = yield* atPrimary({
          $schema: "https://example.org/some/other/schema.json",
          skills: [validSkill],
        });

        expect(checkpoint.status).toBe("partial");
        expect(checkpoint.score).toBe(5);
      }),
    );
  });

  it.effect("prints a float $schema as Elixir prints a float", () =>
    Effect.gen(function* () {
      for (const [schema, note] of [
        [1e21, "non-canonical $schema (1.0e21)"],
        [0.00012, "non-canonical $schema (1.2e-4)"],
        [1.5, "non-canonical $schema (1.5)"],
      ] as const) {
        const checkpoint = yield* atPrimary({ $schema: schema, skills: [{ name: "x" }] });
        expect(checkpoint.details_bindings?.["schema_note"]).toBe(note);
      }
    }),
  );

  it.effect("dies on a surrogate code point in a $schema list, as List.to_string/1 raises", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(atPrimary({ $schema: [55_296], skills: [{ name: "x" }] }));

      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  describe("scoring edges", () => {
    it.effect("a strict entry needs a name and a string digest", () =>
      Effect.gen(function* () {
        const { name: _name, ...withoutName } = validSkill;
        for (const skill of [withoutName, { ...validSkill, digest: [validDigest] }]) {
          const checkpoint = yield* atPrimary({ $schema: v020Schema, skills: [skill] });
          expect(checkpoint.status).toBe("partial");
          expect(checkpoint.reason_code).toBe("skills_index_invalid_entries");
        }
      }),
    );

    it.effect("a lenient entry needs every field, not only an object", () =>
      Effect.gen(function* () {
        const checkpoint = yield* atPrimary({ skills: [{ name: "x", sha256: "abc" }] });

        expect(checkpoint.reason_code).toBe("skills_index_invalid_entries");
        expect(checkpoint.observed).toMatchObject({ valid: 0 });
      }),
    );

    it.effect("empty and legacy indexes are partial with 5 points", () =>
      Effect.gen(function* () {
        for (const document of [
          { $schema: v020Schema, skills: [] },
          { skills: [] },
          { files: [] },
        ]) {
          const checkpoint = yield* atPrimary(document);
          expect(checkpoint.status).toBe("partial");
          expect(checkpoint.score).toBe(5);
          expect(checkpoint.id).toBe("4.11");
        }
      }),
    );
  });
});
