/** The checks of pasted text, before a tool spends quota on it. */
import { byteSize, trim } from "@isagentready/scanner/elixir";
import * as Effect from "effect/Effect";
import { EmptyInput, InputTooLarge } from "../Errors.ts";

/**
 * Refuses text over `maxBytes` bytes of UTF-8 and blank text. The size check
 * comes first: a text of more code units than `maxBytes` has more bytes too,
 * so an oversized paste costs no pass over its text.
 */
export const checkPaste = (
  body: string,
  maxBytes: number,
): Effect.Effect<void, EmptyInput | InputTooLarge> => {
  if (body.length > maxBytes || byteSize(body) > maxBytes) {
    return Effect.fail(new InputTooLarge({ maxBytes }));
  }
  return trim(body) === "" ? Effect.fail(new EmptyInput()) : Effect.void;
};
