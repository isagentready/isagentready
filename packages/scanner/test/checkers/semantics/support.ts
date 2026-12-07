/** Helpers of the semantics checker tests. */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { checkSemantics } from "../../../src/checkers/semantics.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { interpolate } from "../../../src/messages.ts";

const absent: Checkpoint = {
  id: "absent",
  name: "absent",
  status: "skip",
  score: -1,
  max_score: -1,
  details: "The checker gave no checkpoint with this id.",
};

/** The checkpoint `id` of the checker result for `html`. A missing id gives a checkpoint that fails each assertion. */
export const checkpoint = (html: string, id: string): Checkpoint =>
  Option.getOrElse(
    Arr.findFirst(checkSemantics(html).checkpoints, (entry) => entry.id === id),
    () => absent,
  );

/** The details with the bindings filled in. */
export const details = (entry: Checkpoint): string =>
  interpolate(entry.details, entry.details_bindings ?? {});
