/**
 * The variable in which the scripts of `tools/deploy/bin` pass the arguments to an entry, as the
 * scripts write it: each argument with a NUL byte at the end, encoded with Base64.
 */
import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";

export const argumentsVariable = (
  args: ReadonlyArray<string>,
): { readonly STACK_ARGUMENTS: string } => ({
  STACK_ARGUMENTS: Base64.encode(
    Arr.join(
      Arr.map(args, (arg) => `${arg}\u0000`),
      "",
    ),
  ),
});
