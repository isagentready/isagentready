/**
 * The checkpoint index of `llms-full.txt`: one line per checkpoint of methodology 2027-01, the
 * version of new scans. The Elixir task `mix isagentready.openapi` wrote the same block for
 * methodology 2026-10-30; the web app owns its copy of the file (`ownedFiles`).
 *
 *     node apps/web/scripts/write-checkpoint-index.ts
 *
 * The unit test `test/static-files.test.ts` fails when the block of the file differs.
 */
import { makeCheckpointCatalog } from "@isagentready/scanner/checkpoint-catalog";
import { definitions202701 } from "@isagentready/scanner/checkpoint-catalog-2027-01";
import { methodology202701 } from "@isagentready/scanner/methodology-2027-01";

export const indexStart = "<!-- checkpoint-index:start -->";
export const indexEnd = "<!-- checkpoint-index:end -->";

const host = "isagentready.com";

/** The lines between the markers. */
export const checkpointIndex202701 = (): string => {
  const lines = definitions202701(makeCheckpointCatalog({ host })).map(
    (definition) =>
      `- ${definition.id} (${definition.legacy_id}) ${definition.name}: stage ${definition.stage}, ` +
      `strength ${definition.strength ?? "none"}, AR ${
        definition.ar_practice_ids.length === 0 ? "none" : definition.ar_practice_ids.join(" ")
      }, https://${host}/api/v2/checkpoints/${definition.id}, strength source ${
        definition.strength_source ?? "none"
      }`,
  );
  return [
    `Methodology ${methodology202701}. One line per checkpoint: stable id, legacy id, name, stage, legacy priority, agentready.org practice ids, the JSON definition and strength source. Relations do not certify conformance; ar_strengths in the JSON lists normative levels.`,
    "",
    ...lines,
  ].join("\n");
};

/** The text with the block between the markers replaced, or null without both markers. */
export const withCheckpointIndex = (text: string): string | null => {
  const start = text.indexOf(indexStart);
  const end = text.indexOf(indexEnd);
  return start === -1 || end < start
    ? null
    : `${text.slice(0, start)}${indexStart}\n${checkpointIndex202701()}\n${text.slice(end)}`;
};
