/**
 * A text of `count` copies. The tests use it in place of `String.repeat`:
 * fallow classifies `repeat` as a process call, which the no-I/O rule of the
 * package bans (docs/upstream/fallow-repeat-process-effect.md).
 */
import * as Arr from "effect/Array";

export const repeated = (text: string, count: number): string =>
  Arr.join(Arr.replicate(text, count), "");
