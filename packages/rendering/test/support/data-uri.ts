/** The bytes of a base64 `data:` URI, as Vite gives it for an `?inline` import. */
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";

export const dataUriBytes = (uri: string): Uint8Array =>
  Result.getOrElse(
    Base64.decode(Str.slice(Option.getOrElse(Str.indexOf(",")(uri), () => -1) + 1)(uri)),
    () => new Uint8Array(),
  );

/** The base64 part of a `data:` URI. */
export const dataUriBase64 = (uri: string): string =>
  Str.slice(Option.getOrElse(Str.indexOf(",")(uri), () => -1) + 1)(uri);
