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
 * The value without the given character at its end, at any count. A loop,
 * because a regex such as `/\/+$/` takes quadratic time on a long run of the
 * character that does not end the value.
 */
export const trimTrailing = (value: string, character: "." | "/" | "]"): string => {
  let end = value.length;
  while (end > 0 && value[end - 1] === character) {
    end -= 1;
  }
  return Str.slice(value, 0, end);
};

/** `String.trim_trailing(value, "/")`. */
export const trimTrailingSlashes = (value: string): string => trimTrailing(value, "/");

/** A host without the brackets of an IPv6 literal. */
export const withoutBrackets = (host: string): string =>
  trimTrailing(Str.replace(host, /^\[+/, ""), "]");

/** True when `character` is one of the six ASCII whitespace characters (`\s` without Unicode). */
export const isAsciiSpace = (character: string | undefined): boolean =>
  character === " " ||
  character === "\t" ||
  character === "\n" ||
  character === "\v" ||
  character === "\f" ||
  character === "\r";
