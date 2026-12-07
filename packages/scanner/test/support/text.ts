/** Test text helpers. */
import * as Arr from "effect/Array";

/** `count` copies of `value`, joined. */
export const repeat = (value: string, count: number): string =>
  Arr.join(
    Arr.makeBy(count, () => value),
    "",
  );
