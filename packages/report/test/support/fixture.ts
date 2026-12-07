/** Loads the Elixir reference file of `parity/oracle.exs`. */
import { brotliDecompressSync } from "node:zlib";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import compressed from "../parity/elixir-report.json.br?inline";

const base64 = Str.slice(Option.getOrElse(Str.indexOf(",")(compressed), () => -1) + 1)(compressed);

const decoded = Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
  brotliDecompressSync(Buffer.from(base64, "base64")).toString("utf8"),
);

/** The decoded reference, or `null` when the file does not decode. */
export const elixirReference: unknown = Result.isSuccess(decoded) ? decoded.success : null;
