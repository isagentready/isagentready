/** Port of `Isagentready.Text`. */
import * as Str from "effect/String";
import { byteSize } from "./elixir.ts";

/**
 * `Text.truncate_bytes/2`: the longest prefix of whole code points whose
 * UTF-8 encoding fits in `maxBytes`.
 */
export const truncateBytes = (value: string, maxBytes: number): string => {
  if (byteSize(value) <= maxBytes) {
    return value;
  }
  let size = 0;
  let end = 0;
  for (const character of value) {
    const characterSize = byteSize(character);
    if (size + characterSize > maxBytes) {
      break;
    }
    size += characterSize;
    end += character.length;
  }
  return Str.slice(value, 0, end);
};

/**
 * `String.trim_trailing(value, "/")`. A loop, because the regex `/\/+$/`
 * takes quadratic time on a long run of slashes that does not end the value.
 */
export const trimTrailingSlashes = (value: string): string => {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }
  return Str.slice(value, 0, end);
};
