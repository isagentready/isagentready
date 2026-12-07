/**
 * Linear scans for the error-page patterns of the discovery checker. The
 * Elixir checker runs these patterns as regexes on whole bodies. In
 * JavaScript they take quadratic time on hostile input, for example on many
 * `<title` without `>` or on a long text with many `404` and no end tag.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { downcaseAscii } from "../../elixir.ts";
import { indexFrom } from "../../text-scan.ts";

const greater = />/g;
const less = /</g;

/**
 * The PCRE pattern `<(?:NAMES)[^>]*>[^<]*(?:NEEDLES)[^<]*<\/CLOSE` with the
 * `i` flag, as a test. The text between `>` and the next `<` must contain a
 * needle, and the next `<` must start `</CLOSE`. All candidates that share
 * one `>` share the result, and the texts of different `>` do not overlap,
 * so each character is read a bounded number of times. `names`, `needles`
 * and `close` are lowercase ASCII.
 */
export const tagTextContains = (
  body: string,
  names: ReadonlyArray<string>,
  needles: ReadonlyArray<string>,
  close: string,
): boolean => {
  const open = new RegExp(`<(?:${Arr.join(names, "|")})`, "gi");
  let lastGreater = -1;
  let checkedGreater = -1;
  for (
    let start = indexFrom(open, body, 0);
    start !== -1;
    start = indexFrom(open, body, start + 1)
  ) {
    const tagEnd = open.lastIndex;
    const gt = lastGreater >= tagEnd ? lastGreater : indexFrom(greater, body, tagEnd);
    lastGreater = gt;
    if (gt === -1) {
      return false;
    }
    if (gt !== checkedGreater) {
      checkedGreater = gt;
      const lt = indexFrom(less, body, gt + 1);
      if (lt === -1) {
        return false;
      }
      const text = downcaseAscii(Str.slice(body, gt + 1, lt));
      const closing = downcaseAscii(Str.slice(body, lt, lt + 2 + close.length));
      if (closing === `</${close}` && Arr.some(needles, (needle) => Str.includes(text, needle))) {
        return true;
      }
    }
  }
  return false;
};
