/**
 * The two parts of an Alchemy command line. The Alchemy CLI reads flags only before the first
 * `--`. It reads each argument after it as an operand, also an argument that starts with `-`
 * (`effect/src/cli/internal/lexer.ts`).
 */
import * as Arr from "effect/Array";

/** The argument after which the Alchemy CLI reads no flag. */
export const OPERANDS_SEPARATOR = "--";

/** The arguments that the Alchemy CLI reads as flags: each argument before the first `--`. */
export const flagsOf = (args: ReadonlyArray<string>): Array<string> =>
  Arr.takeWhile(args, (arg) => arg !== OPERANDS_SEPARATOR);

/** The arguments after the first `--`. The Alchemy CLI reads each one as an operand. */
export const operandsOf = (args: ReadonlyArray<string>): Array<string> =>
  Arr.drop(args, flagsOf(args).length + 1);
