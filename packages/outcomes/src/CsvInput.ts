/**
 * The bounded CSV input of an owner import, as the streamed path of the
 * Elixir importers reads a file (`parse_paths/3`, `parse_path/2`):
 *
 * 1. The declared size must be at most the limit (`file_too_large`). Elixir
 *    read it with `File.stat/1` before the first line. The reader also counts
 *    the bytes, so a body larger than its declared size stops the same way.
 * 2. `NimbleCSV.to_line_stream/1` cuts the bytes after each `\n`. Each line,
 *    with its line end, must be at most the line limit (`line_too_long`), and
 *    valid UTF-8 without a NUL byte (`invalid_encoding`).
 * 3. The lines go to the CSV push parser, which gives each row to the
 *    importer. A row callback can stop the read: the rest is never read, as
 *    with the lazy Elixir stream.
 *
 * A Search Console file drops one UTF-8 byte order mark at its start
 * (`File.stream!/3` with `:trim_bom`). A crawler log keeps it.
 */
import { isValidUtf8 } from "@isagentready/outbound-transport/bytes";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { makeCsvParser, type RowVerdict } from "./Csv.ts";

/** The failures of the input, with the Elixir reason atoms. */
type InputFailure =
  | "invalid_file"
  | "file_too_large"
  | "line_too_long"
  | "invalid_encoding"
  | "malformed_csv";

export interface InputLimits {
  /** The size that the upload declared. A body of another size is `invalid_file`. */
  readonly declaredBytes: number;
  readonly maxBytes: number;
  readonly maxLineBytes: number;
  readonly trimBom: boolean;
}

/** What the reader gives back: the end of the input, a failure, or a stop of the row callback. */
type InputResult =
  | { readonly kind: "end" }
  | { readonly kind: "stopped" }
  | { readonly kind: "failed"; readonly reason: InputFailure };

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

const bom = [0xef, 0xbb, 0xbf] as const;

/** The checks of one complete line, then the text of the line. */
const checkLine = (
  line: Uint8Array,
  maxLineBytes: number,
): { readonly text: string } | { readonly reason: InputFailure } => {
  if (line.length > maxLineBytes) {
    return { reason: "line_too_long" };
  }
  return line.includes(0) || !isValidUtf8(line)
    ? { reason: "invalid_encoding" }
    : { text: decoder.decode(line) };
};

const concat = (left: Uint8Array, right: Uint8Array): Uint8Array => {
  const joined = new Uint8Array(left.length + right.length);
  joined.set(left);
  joined.set(right, left.length);
  return joined;
};

/**
 * The bytes without a leading byte order mark, or `null` when the bytes may
 * still become one and the next chunk must decide.
 */
const withoutBom = (bytes: Uint8Array): Uint8Array | null => {
  if (bytes.length < bom.length) {
    return Arr.every(Array.from(bytes), (byte, index) => bom[index] === byte) ? null : bytes;
  }
  return Arr.every(bom, (byte, index) => bytes[index] === byte)
    ? bytes.subarray(bom.length)
    : bytes;
};

/**
 * A push reader: `push` takes the next chunk of bytes, `end` the end of the
 * input. Each gives `null` to go on, or the result that ends the read.
 */
const makeCsvInput = (
  limits: InputLimits,
  onRow: (row: ReadonlyArray<string>) => RowVerdict,
): {
  readonly push: (chunk: Uint8Array) => InputResult | null;
  readonly end: () => InputResult;
} => {
  let stopped = false;
  const parser = makeCsvParser((row) => {
    const verdict = onRow(row);
    stopped = verdict === "stop";
    return verdict;
  });
  // The start of a line that has no line end yet, as parts: a chunk is copied once.
  let parts: Array<Uint8Array> = [];
  let partsLength = 0;
  // The first bytes of a Search Console file, until a byte order mark is decided.
  let head: Uint8Array | null = limits.trimBom ? new Uint8Array(0) : null;
  let total = 0;

  const feed = (line: Uint8Array): InputResult | null => {
    const checked = checkLine(line, limits.maxLineBytes);
    if ("reason" in checked) {
      return { kind: "failed", reason: checked.reason };
    }
    if (parser.push(checked.text)) {
      return null;
    }
    return stopped ? { kind: "stopped" } : { kind: "failed", reason: "malformed_csv" };
  };

  /** The pending parts and `tail` as one line. */
  const takeLine = (tail: Uint8Array): Uint8Array => {
    const line = new Uint8Array(partsLength + tail.length);
    let offset = 0;
    for (const part of parts) {
      line.set(part, offset);
      offset += part.length;
    }
    line.set(tail, offset);
    parts = [];
    partsLength = 0;
    return line;
  };

  /** Feeds each complete line of `bytes` and keeps the rest for the next chunk. */
  const scan = (bytes: Uint8Array): InputResult | null => {
    let from = 0;
    for (let index = bytes.indexOf(10); index !== -1; index = bytes.indexOf(10, from)) {
      const result = feed(takeLine(bytes.subarray(from, index + 1)));
      if (result !== null) {
        return result;
      }
      from = index + 1;
    }
    if (from < bytes.length) {
      parts.push(bytes.slice(from));
      partsLength += bytes.length - from;
    }
    return partsLength > limits.maxLineBytes ? { kind: "failed", reason: "line_too_long" } : null;
  };

  const push = (chunk: Uint8Array): InputResult | null => {
    total += chunk.length;
    if (total > limits.declaredBytes) {
      return { kind: "failed", reason: "invalid_file" };
    }
    if (total > limits.maxBytes) {
      return { kind: "failed", reason: "file_too_large" };
    }
    if (head === null) {
      return scan(chunk);
    }
    const started = concat(head, chunk);
    if (started.length < bom.length && withoutBom(started) === null) {
      head = started;
      return null;
    }
    head = null;
    return scan(withoutBom(started) ?? started);
  };

  const end = (): InputResult => {
    if (total !== limits.declaredBytes) {
      return { kind: "failed", reason: "invalid_file" };
    }
    const rest = head === null ? null : scan(withoutBom(head) ?? head);
    if (rest !== null) {
      return rest;
    }
    if (partsLength > 0) {
      const result = feed(takeLine(new Uint8Array(0)));
      if (result !== null) {
        return result;
      }
    }
    if (parser.end()) {
      return { kind: "end" };
    }
    return stopped ? { kind: "stopped" } : { kind: "failed", reason: "malformed_csv" };
  };

  return { push, end };
};

/** A declared size is a whole number of bytes from 0 up to the limit of the file. */
export const sizeRefusal = (size: number, maxBytes: number): InputFailure | null => {
  if (!Number.isSafeInteger(size) || size < 0) {
    return "invalid_file";
  }
  return size > maxBytes ? "file_too_large" : null;
};

/** Reads a stream of byte chunks into the row callback. */
export const readCsvStream = <E, R>(
  chunks: Stream.Stream<Uint8Array, E, R>,
  limits: InputLimits,
  onRow: (row: ReadonlyArray<string>) => RowVerdict,
): Effect.Effect<InputResult, E, R> =>
  Effect.suspend(() => {
    const input = makeCsvInput(limits, onRow);
    let result: InputResult | null = null;
    return Stream.runForEachWhile(chunks, (chunk) =>
      Effect.sync(() => {
        result = input.push(chunk);
        return result === null;
      }),
    ).pipe(Effect.map(() => result ?? input.end()));
  });
