/**
 * The resource templates of the checkpoint contract. Port of
 * `resource_templates/0` and `read_resource/1` of `McpController`.
 * `{version}` takes a methodology version or `current`; `{id}` takes a
 * stable or a legacy checkpoint id.
 */
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import type { QueryError } from "@isagentready/db/Errors";
import { getCheckpoint, methodologyDocument } from "@isagentready/report/checkpoint-query";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { checkpointCatalog } from "../reports/builder.ts";
import { sortedJsonText } from "./results.ts";

const METHODOLOGY_URI = "isagentready://methodology/";
const CHECKPOINT_URI = "isagentready://checkpoints/";

/** `resource_templates/0`. */
export const resourceTemplates = [
  {
    uriTemplate: `${METHODOLOGY_URI}{version}`,
    name: "IsAgentReady methodology",
    description:
      "Versioned methodology spec: stages, AR practices, changelog and checkpoint definitions. Use current for the current version.",
    mimeType: "application/json",
  },
  {
    uriTemplate: `${CHECKPOINT_URI}{id}`,
    name: "IsAgentReady checkpoint definition",
    description:
      "One checkpoint definition by stable or legacy id, with fix steps, verify command and aggregate rates.",
    mimeType: "application/json",
  },
];

interface ResourceContent {
  readonly uri: string;
  readonly mimeType: string;
  readonly text: string;
}

const jsonResource = (
  uri: string,
  document: Result.Result<unknown, unknown>,
): ResourceContent | undefined =>
  Result.match(document, {
    onFailure: () => undefined,
    onSuccess: (value) => ({ uri, mimeType: "application/json", text: sortedJsonText(value) }),
  });

/** `read_resource/1` for the two templates. Another URI is `undefined`. */
export const readTemplateResource = (
  uri: string,
): Effect.Effect<ResourceContent | undefined, QueryError, Benchmarks> =>
  Effect.gen(function* () {
    if (Str.startsWith(METHODOLOGY_URI)(uri)) {
      const version = Str.slice(METHODOLOGY_URI.length)(uri);
      const args = version === "current" ? {} : { version };
      return jsonResource(uri, methodologyDocument(yield* checkpointCatalog, args));
    }
    if (Str.startsWith(CHECKPOINT_URI)(uri) && uri.length > CHECKPOINT_URI.length) {
      const id = Str.slice(CHECKPOINT_URI.length)(uri);
      return jsonResource(uri, getCheckpoint(yield* checkpointCatalog, { id }));
    }
    return undefined;
  });
