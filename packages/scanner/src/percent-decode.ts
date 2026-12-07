/** Percent decoding with the rules of Elixir `URI.decode/1`. */
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { decodeUtf8, encodeUtf8 } from "./utf8.ts";

/**
 * `URI.decode/1` followed by `String.valid?/1`: the decoded text, or
 * `undefined` when an escape is malformed or the bytes are not UTF-8.
 */
export const uriDecode = (token: string): string | undefined => {
  if (!Str.includes(token, "%")) {
    return token;
  }
  const bytes: Array<number> = [];
  let index = 0;
  while (index < token.length) {
    const character = token[index] ?? "";
    if (character === "%") {
      const hex = Str.slice(token, index + 1, index + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) {
        return undefined;
      }
      bytes.push(Number.parseInt(hex, 16));
      index += 3;
    } else {
      const codePoint = Option.getOrElse(Str.codePointAt(token, index), () => 0);
      const text = String.fromCodePoint(codePoint);
      bytes.push(...Array.from(encodeUtf8(text)));
      index += text.length;
    }
  }
  return decodeUtf8(Uint8Array.from(bytes));
};
