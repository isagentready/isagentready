/**
 * Port of `AgentProtocols.Skills`: checkpoint 4.11, the Agent Skills index
 * with strict v0.2.0 classification.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { Checkpoint } from "../../checkpoint.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { endAnchor } from "../../regex.ts";
import { elixirFloatText, field } from "./extended-support.ts";
import type { JsonObject, Probe, SkillsModule } from "./module.ts";
import { atEndpoint, fetchFirstJsonMap, isNonEmptyString, notFoundAt } from "./support.ts";
import { limitText } from "../../site-values.ts";

const id = "4.11";
const name = "Agent Skills index";
const maxScore = 10;
/** The points of each outcome. The decision code reads them here. */
const points = { full: 10, partial: 5, none: 0 } as const;
const skillsPaths: ReadonlyArray<string> = [
  "/.well-known/agent-skills/index.json",
  "/.well-known/skills/index.json",
];

const why =
  "Agent Skills Discovery (cloudflare/agent-skills-discovery-rfc v0.2.0) lets sites publish a directory of agent-callable skills with SHA-256 verifiable SKILL.md content. Cloudflare's isitagentready.com checks this for Level 4-5 readiness.";

const references = [
  {
    title: "cloudflare/agent-skills-discovery-rfc",
    url: "https://github.com/cloudflare/agent-skills-discovery-rfc",
  },
  { title: "agentskills.io", url: "https://agentskills.io" },
];

const codeExample =
  '{\n  "$schema": "https://raw.githubusercontent.com/cloudflare/agent-skills-discovery-rfc/main/schema/index.schema.json",\n  "version": "0.2.0",\n  "skills": [\n    {\n      "name": "search-products",\n      "type": "skill-md",\n      "description": "Search the product catalog",\n      "url": "https://example.com/.well-known/agent-skills/search-products/SKILL.md",\n      "digest": "sha256:abc123..."\n    }\n  ]\n}';

const v020Schema =
  "https://raw.githubusercontent.com/cloudflare/agent-skills-discovery-rfc/main/schema/index.schema.json";
const validTypes: ReadonlyArray<string> = ["skill-md", "archive"];
// PCRE `$` also matches before a final newline. A fixed-length pattern: linear.
const digestPattern = new RegExp(`^sha256:[a-f0-9]{64}${endAnchor}`, "i");

// Canonical `$schema` substrings that identify an index as v0.2.0.
const v020SchemaSubstrings: ReadonlyArray<string> = [
  "agent-skills-discovery-rfc",
  "agentskills.io",
  "schemas.agentskills.io",
];

const base = {
  id,
  name,
  why,
  references,
} as const;

const isStrictEntry = (entry: JsonValue): boolean => {
  if (!isJsonObject(entry)) {
    return false;
  }
  const type = field(entry, "type");
  const digest = field(entry, "digest");
  return (
    isNonEmptyString(field(entry, "name")) &&
    typeof type === "string" &&
    Arr.contains(validTypes, type) &&
    isNonEmptyString(field(entry, "description")) &&
    isNonEmptyString(field(entry, "url")) &&
    typeof digest === "string" &&
    digestPattern.test(digest)
  );
};

// Lenient mode accepts the legacy v0.1.0 shape: name, type, description, url
// and either digest or sha256 with a non-empty string value.
const isLenientEntry = (entry: JsonValue): boolean =>
  isJsonObject(entry) &&
  Arr.every(["name", "type", "description", "url"], (key) => isNonEmptyString(field(entry, key))) &&
  (isNonEmptyString(field(entry, "digest")) || isNonEmptyString(field(entry, "sha256")));

/**
 * `"#{value}"` for a `$schema` value: the `String.Chars` text. A map, or a
 * list with an element that is not text, raises in Elixir. `undefined`
 * stands for that raise.
 */
const charsOf = (value: JsonValue): string | undefined => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    // A JSON integer stays an integer; the port cannot see `1.0` (see the port guide).
    return Number.isInteger(value) && Math.abs(value) < 1e21
      ? String(value)
      : elixirFloatText(value);
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  if (value === null) {
    return "";
  }
  if (isJsonArray(value)) {
    const parts = Arr.map(value, (item) =>
      typeof item === "number" &&
      Number.isInteger(item) &&
      item >= 0 &&
      item <= 0x10_ff_ff &&
      // `List.to_string/1` raises on a surrogate code point.
      (item < 0xd8_00 || item > 0xdf_ff)
        ? String.fromCodePoint(item)
        : isJsonArray(item) || typeof item === "string"
          ? charsOf(item)
          : undefined,
    );
    return Arr.every(parts, (part) => part !== undefined) ? Arr.join(parts, "") : undefined;
  }
  return undefined;
};

/**
 * The defect of a `$schema` value without a text form. Elixir raises in the
 * probe task, and the composition then gives the timeout checkpoint of 4.11.
 */
export class SkillsSchemaUnprintable extends Schema.TaggedError<SkillsSchemaUnprintable>()(
  "@isagentready/scanner/SkillsSchemaUnprintable",
  {},
) {}

const empty = (endpoint: string, observed: JsonObject): Checkpoint => ({
  ...base,
  status: "partial",
  score: points.partial,
  max_score: maxScore,
  reason_code: "skills_index_empty",
  observed,
  details: 'Agent Skills index at %{url} has an empty "skills" array.',
  details_bindings: { url: endpoint },
  recommendation:
    "Populate the skills array with entries containing name, type (skill-md or archive), description, url, and digest (sha256:{64-hex}).",
  code_example: codeExample,
});

const classifyStrict = (skills: ReadonlyArray<JsonValue>, endpoint: string): Checkpoint => {
  const total = skills.length;
  const valid = Arr.filter(skills, isStrictEntry).length;
  if (total > 0 && valid === total) {
    return {
      ...base,
      status: "pass",
      score: points.full,
      max_score: maxScore,
      details:
        "Found valid Agent Skills index at %{url} with %{total} skill(s) under cloudflare/agent-skills-discovery-rfc v0.2.0 (name, type=skill-md|archive, description, url, digest=sha256:{64-hex}).",
      details_bindings: { url: endpoint, total: String(total) },
      recommendation: null,
      code_example: null,
    };
  }
  if (total > 0) {
    return {
      ...base,
      status: "partial",
      score: points.partial,
      max_score: maxScore,
      reason_code: "skills_index_invalid_entries",
      observed: { url: endpoint, total, valid },
      details:
        "Agent Skills index at %{url} declares v0.2.0 ($schema present) and has %{total} skill(s), but only %{valid} pass strict validation (name, type=skill-md|archive, description, url, digest=sha256:{64-hex}).",
      details_bindings: { url: endpoint, total: String(total), valid: String(valid) },
      recommendation:
        "Ensure every skill entry contains name, type (skill-md or archive), description, url, and digest formatted as sha256:{64-hex}.",
      code_example: codeExample,
    };
  }
  return empty(endpoint, { url: endpoint, total: 0 });
};

/** The `$schema` of a legacy index: the raw value, its text and the `schema_note`. */
interface LegacySchema {
  readonly value: JsonValue;
  readonly text: string | null;
  readonly note: string;
}

/** `schema_note`. `undefined` stands for the raise of `"#{value}"` in Elixir. */
const legacySchemaOf = (schema: JsonValue | undefined): LegacySchema | undefined => {
  if (schema === undefined || schema === null) {
    return { value: null, text: null, note: "no top-level $schema" };
  }
  const full = charsOf(schema);
  if (full === undefined) {
    return undefined;
  }
  // The `$schema` value comes from the site: its text is bounded, and a text
  // or a list is kept as the bounded text in `observed`.
  const text = limitText(full, "url");
  const value = typeof schema === "string" || isJsonArray(schema) ? text : schema;
  return { value, text, note: `non-canonical $schema (${text})` };
};

// Entries match the v0.2.0 shape without a canonical $schema: partial
// credit. Elixir puts the note into the message text. The note can hold the
// `$schema` value of the site, so the port binds it instead.
const schemaMissing = (endpoint: string, total: number, schema: LegacySchema): Checkpoint => ({
  ...base,
  status: "partial",
  score: points.partial,
  max_score: maxScore,
  reason_code: "skills_index_schema_missing",
  observed: { url: endpoint, total, schema: schema.value },
  ...(schema.text === null
    ? {
        details:
          "Agent Skills index at %{url} has %{total} v0.2.0-shaped skill(s) but no top-level $schema. Add the canonical $schema (cloudflare/agent-skills-discovery-rfc index.schema.json) for full credit.",
        details_bindings: { url: endpoint, total: String(total) },
      }
    : {
        details:
          "Agent Skills index at %{url} has %{total} v0.2.0-shaped skill(s) but %{schema_note}. Add the canonical $schema (cloudflare/agent-skills-discovery-rfc index.schema.json) for full credit.",
        details_bindings: { url: endpoint, total: String(total), schema_note: schema.note },
      }),
  recommendation: `Add top-level "$schema": "${v020Schema}" so the index is recognized as v0.2.0.`,
  code_example: codeExample,
});

const legacyEntries = (endpoint: string, total: number, schema: LegacySchema): Checkpoint => ({
  ...base,
  status: "partial",
  score: points.partial,
  max_score: maxScore,
  reason_code: "skills_index_legacy_entries",
  observed: { url: endpoint, total, schema: schema.value },
  details:
    'Agent Skills index at %{url} appears to use the legacy v0.1.0 shape (%{schema_note}). Upgrade to v0.2.0: add $schema, set type to "skill-md" or "archive", and use "digest" with a sha256:{64-hex} value.',
  details_bindings: { url: endpoint, schema_note: schema.note },
  recommendation: `Migrate to v0.2.0: add "$schema": "${v020Schema}", rename "sha256" to "digest" (prefix value with "sha256:"), and use type "skill-md" or "archive".`,
  code_example: codeExample,
});

const legacyInvalid = (
  endpoint: string,
  total: number,
  valid: number,
  schema: LegacySchema,
): Checkpoint => ({
  ...base,
  status: "partial",
  score: points.partial,
  max_score: maxScore,
  reason_code: "skills_index_invalid_entries",
  observed: { url: endpoint, total, valid, schema: schema.value },
  details:
    "Agent Skills index at %{url} has %{total} skill(s) but only %{valid} include the required fields (name, type, description, url, plus digest or sha256). %{schema_note}.",
  details_bindings: {
    url: endpoint,
    total: String(total),
    valid: String(valid),
    schema_note: schema.note,
  },
  recommendation:
    "Migrate to cloudflare/agent-skills-discovery-rfc v0.2.0: add $schema, ensure each entry has name, type (skill-md or archive), description, url, and digest (sha256:{64-hex}).",
  code_example: codeExample,
});

/** `classify_skills_legacy/7`: the index without a canonical v0.2.0 `$schema`. */
const classifyLegacy = (
  skills: ReadonlyArray<JsonValue>,
  endpoint: string,
  schemaValue: JsonValue | undefined,
): Effect.Effect<Checkpoint> => {
  const schema = legacySchemaOf(schemaValue);
  if (schema === undefined) {
    return Effect.die(new SkillsSchemaUnprintable({}));
  }
  const total = skills.length;
  if (total === 0) {
    return Effect.succeed(empty(endpoint, { url: endpoint, total: 0, schema: schema.value }));
  }
  if (Arr.every(skills, isStrictEntry)) {
    return Effect.succeed(schemaMissing(endpoint, total, schema));
  }
  const validLenient = Arr.filter(skills, isLenientEntry).length;
  return Effect.succeed(
    validLenient === total
      ? legacyEntries(endpoint, total, schema)
      : legacyInvalid(endpoint, total, validLenient, schema),
  );
};

const classify = (
  skills: ReadonlyArray<JsonValue>,
  json: JsonObject,
  endpoint: string,
): Effect.Effect<Checkpoint> => {
  const schema = field(json, "$schema");
  const strict =
    typeof schema === "string" &&
    Arr.some(v020SchemaSubstrings, (substring) => Str.includes(schema, substring));
  return strict
    ? Effect.succeed(classifyStrict(skills, endpoint))
    : classifyLegacy(skills, endpoint, schema);
};

const legacyFiles: Checkpoint = {
  ...base,
  status: "partial",
  score: points.partial,
  max_score: maxScore,
  reason_code: "skills_index_legacy_files",
  details:
    'Endpoint at %{url} uses the legacy v0.1.0 "files" array. Upgrade to v0.2.0 with a "skills" array, top-level "$schema", and per-entry "digest" (sha256:{64-hex}).',
  recommendation:
    'Migrate to cloudflare/agent-skills-discovery-rfc v0.2.0: rename "files" to "skills", add "$schema", set each entry\'s type to "skill-md" or "archive", and use "digest" with a sha256:{64-hex} value.',
  code_example: codeExample,
};

const skillsMissing: Checkpoint = {
  ...base,
  status: "partial",
  score: points.partial,
  max_score: maxScore,
  reason_code: "skills_index_skills_missing",
  details: 'Endpoint at %{url} returns JSON but is missing the required "skills" array.',
  recommendation:
    'Add a top-level "skills" array where each entry has name, type (skill-md or archive), description, url, and digest (sha256:{64-hex}).',
  code_example: codeExample,
};

const notFound: Checkpoint = {
  ...base,
  status: "fail",
  score: points.none,
  max_score: maxScore,
  reason_code: "skills_index_missing",
  details:
    "No Agent Skills index found at /.well-known/agent-skills/index.json or /.well-known/skills/index.json.",
  recommendation:
    'Publish an Agent Skills index per cloudflare/agent-skills-discovery-rfc v0.2.0 with top-level "$schema" and each skill\'s name, type (skill-md or archive), description, url, and digest (sha256:{64-hex}).',
  code_example: codeExample,
};

/** `Skills.check/2`: 4.11. */
export const checkSkills = (baseUrl: string): Probe<Checkpoint> =>
  Effect.gen(function* () {
    const found = yield* fetchFirstJsonMap(skillsPaths, baseUrl);
    if (found === undefined) {
      return notFoundAt(notFound, skillsPaths);
    }
    const skills = field(found.json, "skills");
    if (isJsonArray(skills)) {
      return yield* classify(skills, found.json, found.endpoint);
    }
    return atEndpoint(
      isJsonArray(field(found.json, "files")) ? legacyFiles : skillsMissing,
      found.endpoint,
    );
  });

/** The 4.11 module of the composition. */
export const skills: SkillsModule = { check: checkSkills };
