/**
 * Port of `PublicReport.CheckpointQuery`: the read-only checkpoint queries of
 * the agent surfaces (MCP tools and A2A skills). The arguments are the
 * untrusted JSON object of a tool call. The shapes and the default version
 * equal those of `GET /api/v2/checkpoints` and `GET /api/v2/checkpoints/:id`.
 */
import type { CheckpointCatalog } from "@isagentready/scanner/checkpoint-catalog";
import {
  changelogWith202701,
  isPublishedVersion,
  type PublishedCatalog,
  publishedCatalog,
  versionsWith202701,
} from "@isagentready/scanner/checkpoint-catalog-2027-01";
import type { Definition } from "@isagentready/scanner/checkpoint-catalog/definition";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { jsonText, neutralizeControls } from "./text.ts";
import { fillVerify, validateDomain } from "./routes.ts";
import { fieldOf, isFields } from "./values.ts";

/** `invalid_argument` is a bad argument; `not_found` is an unknown checkpoint id. */
export class CheckpointQueryFailed extends Schema.TaggedError<CheckpointQueryFailed>()(
  "@isagentready/report/CheckpointQueryFailed",
  {
    reason: Schema.Literals(["invalid_argument", "not_found"]),
    message: Schema.String,
  },
) {}

type Arguments = Readonly<Record<string, unknown>>;

/** The longest argument text that a message repeats. A longer value is cut. */
const maxEchoBytes = 120;

/** `inspect/1` of an argument in an error message: a bounded JSON string. */
const echo = (input: unknown): string => {
  const text = neutralizeControls(
    jsonText(typeof input === "string" ? Str.slice(0, maxEchoBytes)(input) : input),
  );
  return text.length > maxEchoBytes + 2 ? `${Str.slice(0, maxEchoBytes)(text)}...` : text;
};

/**
 * A list filter: absent or `null` means no filter. Elixir compares any other
 * value with the catalog field, so a value that is not a string matches no
 * definition.
 */
const filterValues = (args: Arguments): ReadonlyArray<string | null> | null => {
  const values = Arr.map(["stage", "strength", "category", "ar"], (name) => fieldOf(args, name));
  return Arr.every(values, (value) => value === null || typeof value === "string")
    ? Arr.map(values, (value) => (typeof value === "string" ? value : null))
    : null;
};

const versionOf = (args: Arguments): Result.Result<string, CheckpointQueryFailed> => {
  const version = fieldOf(args, "version");
  if (version === null) {
    return Result.succeed(currentMethodologyVersion);
  }
  return typeof version === "string" && isPublishedVersion(version)
    ? Result.succeed(version)
    : Result.fail(
        new CheckpointQueryFailed({
          reason: "invalid_argument",
          message: `Unknown methodology version ${echo(version)}. Supported versions: ${Arr.join(versionsWith202701, ", ")}`,
        }),
      );
};

const domainOf = (args: Arguments): Result.Result<string | null, CheckpointQueryFailed> => {
  const domain = fieldOf(args, "domain");
  if (domain === null) {
    return Result.succeed(null);
  }
  const valid = validateDomain(domain);
  return valid === null
    ? Result.fail(
        new CheckpointQueryFailed({
          reason: "invalid_argument",
          message:
            "domain must be a bare hostname such as example.com, with no scheme, port, path or spaces.",
        }),
      )
    : Result.succeed(valid);
};

export interface DefinitionWithAggregate extends Definition {
  readonly aggregate: ReturnType<CheckpointCatalog["aggregate"]>;
}

export interface CheckpointListResult {
  readonly methodology_version: string;
  readonly count: number;
  readonly checkpoints: ReadonlyArray<DefinitionWithAggregate>;
}

const withAggregate = (
  catalog: PublishedCatalog,
  definition: Definition,
): DefinitionWithAggregate => ({
  ...definition,
  aggregate: catalog.aggregate(definition.id),
});

/** `list/1`: definitions with the filters stage, strength, category, ar, version and include_retired. */
export const listCheckpoints = (
  base: CheckpointCatalog,
  input: unknown,
): Result.Result<CheckpointListResult, CheckpointQueryFailed> => {
  const catalog = publishedCatalog(base);
  const args: Arguments = isFields(input) ? input : {};
  return Result.map(versionOf(args), (version) => {
    const filters = filterValues(args);
    const definitions =
      filters === null
        ? []
        : catalog.list({
            version,
            stage: filters[0] ?? null,
            strength: filters[1] ?? null,
            category: filters[2] ?? null,
            ar: filters[3] ?? null,
            includeRetired: fieldOf(args, "include_retired") === true,
          });
    return {
      methodology_version: version,
      count: definitions.length,
      checkpoints: Arr.map(definitions, (definition) => withAggregate(catalog, definition)),
    };
  });
};

/**
 * `get/1`: one definition by stable or legacy id, with its aggregate. A
 * `domain` argument fills the placeholders of `verify`; it must be a bare
 * hostname, because `verify.command` and `verify.rescan` are shell commands.
 */
export const getCheckpoint = (
  base: CheckpointCatalog,
  input: unknown,
): Result.Result<DefinitionWithAggregate, CheckpointQueryFailed> => {
  const catalog = publishedCatalog(base);
  const args: Arguments = isFields(input) ? input : {};
  const id = fieldOf(args, "id");
  if (typeof id !== "string") {
    return Result.fail(
      new CheckpointQueryFailed({ reason: "invalid_argument", message: "id is required" }),
    );
  }
  return Result.flatMap(versionOf(args), (version) =>
    Result.flatMap(domainOf(args), (domain) => {
      const found = catalog.lookup(id, version);
      return Result.isSuccess(found)
        ? Result.succeed({
            ...withAggregate(catalog, found.success),
            verify: fillVerify(found.success.verify, domain),
          })
        : Result.fail(
            new CheckpointQueryFailed({
              reason: "not_found",
              message:
                found.failure.reason === "not_in_version"
                  ? `The checkpoint ${echo(id)} is not part of version ${version}.`
                  : `No checkpoint has the id ${echo(id)}. Use list_checkpoints for the ids.`,
            }),
          );
    }),
  );
};

/** `methodology/1`: the `spec` (default), `scoring` or `changelog` document. */
export const methodologyDocument = (
  base: CheckpointCatalog,
  input: unknown,
): Result.Result<unknown, CheckpointQueryFailed> => {
  const catalog = publishedCatalog(base);
  const args: Arguments = isFields(input) ? input : {};
  return Result.flatMap(
    versionOf(args),
    (version): Result.Result<unknown, CheckpointQueryFailed> => {
      const stored = fieldOf(args, "document");
      // `arguments["document"] || "spec"`: `nil` and `false` give the default.
      const document = stored === null || stored === false ? "spec" : stored;
      const notFound = () =>
        new CheckpointQueryFailed({
          reason: "invalid_argument",
          message: "Unknown methodology version.",
        });
      switch (document) {
        case "spec":
          return Result.mapError(catalog.methodology(version), notFound);
        case "scoring":
          return Result.mapError(catalog.scoring(version), notFound);
        case "changelog":
          return Result.succeed({
            current_version: currentMethodologyVersion,
            versions: changelogWith202701(),
          });
        default:
          return Result.fail(
            new CheckpointQueryFailed({
              reason: "invalid_argument",
              message: `document must be spec, scoring or changelog, not ${echo(document)}.`,
            }),
          );
      }
    },
  );
};

/** `stats/1`: the aggregate rates per checkpoint, with the list filters and an optional `id`. */
export const checkpointStats = (
  catalog: CheckpointCatalog,
  input: unknown,
): Result.Result<unknown, CheckpointQueryFailed> => {
  const args: Arguments = isFields(input) ? input : {};
  const id = fieldOf(args, "id");
  return Result.map(listCheckpoints(catalog, args), (list) => {
    const rows = Arr.map(
      Arr.filter(
        list.checkpoints,
        (definition) => id === null || id === definition.id || id === definition.legacy_id,
      ),
      (definition) => ({
        checkpoint_id: definition.id,
        legacy_id: definition.legacy_id,
        name: definition.name,
        stage: definition.stage,
        strength: definition.strength,
        aggregate: definition.aggregate,
      }),
    );
    const source = Arr.findFirst(rows, (row) => row.aggregate !== null).pipe((found) =>
      found._tag === "Some" ? found.value.aggregate : null,
    );
    return {
      methodology_version: list.methodology_version,
      benchmark_version: source?.benchmark_version ?? null,
      source_url: source?.source_url ?? null,
      checkpoints: rows,
    };
  });
};
