/**
 * The scan recording format, version 1
 * (`docs/development/scan-recording-format.md`): the schema of
 * `recording.json` and the loader of a recording directory.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { latin1Bytes } from "../Bytes.ts";
import { type IpAddress, parseIpv4Strict, parseIpv6Strict } from "../IpAddress.ts";
import { ResolverError } from "../Resolver.ts";
import {
  type ClientReason,
  OtherReason,
  PosixReason,
  ProtocolReason,
  TlsReason,
} from "../HttpClient.ts";

/** A header name or value: text when the bytes are UTF-8, else Base64 (`{"base64": ...}`). */
const RecordedBytesSchema = Schema.Union([Schema.String, Schema.Struct({ base64: Schema.String })]);
export type RecordedBytes = typeof RecordedBytesSchema.Type;

const RecordedHeaderSchema = Schema.Tuple([RecordedBytesSchema, RecordedBytesSchema]);

/** An error reason or an exception of the Elixir client. */
const TermSchema = Schema.Struct({
  module: Schema.NullOr(Schema.String),
  reason: Schema.String,
  inspect: Schema.String,
});
export type Term = typeof TermSchema.Type;

const BodyReference = Schema.Struct({ sha256: Schema.String, size: Schema.Int });

const RecordedEventSchema = Schema.Struct({
  type: Schema.Literals(["status", "headers", "data", "done", "error", "other"]),
  status: Schema.optional(Schema.Int),
  headers: Schema.optional(Schema.Array(RecordedHeaderSchema)),
  offset: Schema.optional(Schema.Int),
  size: Schema.optional(Schema.Int),
  error: Schema.optional(TermSchema),
});
export type RecordedEvent = typeof RecordedEventSchema.Type;

const Open = Schema.NullOr(
  Schema.Struct({
    result: Schema.Literals(["ok", "error", "raise"]),
    stage: Schema.optional(Schema.Literals(["connect", "request"])),
    error: Schema.optional(TermSchema),
    at_us: Schema.optional(Schema.Int),
  }),
);

const Recv = Schema.Struct({
  result: Schema.Literals(["ok", "error"]),
  events: Schema.optional(Schema.Array(RecordedEventSchema)),
  error: Schema.optional(TermSchema),
  at_us: Schema.optional(Schema.Int),
});

const HttpEntrySchema = Schema.Struct({
  id: Schema.Int,
  started_us: Schema.optional(Schema.Int),
  request_number: Schema.Int,
  attempt: Schema.Int,
  request: Schema.Struct({
    method: Schema.String,
    url: Schema.String,
    scheme: Schema.String,
    address: Schema.String,
    port: Schema.Int,
    path: Schema.String,
    headers: Schema.Array(RecordedHeaderSchema),
    body: Schema.NullOr(BodyReference),
  }),
  open: Open,
  recvs: Schema.Array(Recv),
  response_body: Schema.NullOr(BodyReference),
  closed: Schema.optional(Schema.Boolean),
});
export type HttpEntry = typeof HttpEntrySchema.Type;

const CallResult = Schema.NullOr(
  Schema.Struct({
    result: Schema.Literals(["ok", "error"]),
    addresses: Schema.optional(Schema.Array(Schema.String)),
    error: Schema.optional(TermSchema),
    at_us: Schema.optional(Schema.Int),
  }),
);

const DnsEntrySchema = Schema.Struct({
  id: Schema.Int,
  started_us: Schema.optional(Schema.Int),
  host: Schema.String,
  family: Schema.Literals(["inet", "inet6"]),
  result: CallResult,
});
export type DnsEntry = typeof DnsEntrySchema.Type;

const TcpEntrySchema = Schema.Struct({
  id: Schema.Int,
  started_us: Schema.optional(Schema.Int),
  address: Schema.String,
  port: Schema.Int,
  result: CallResult,
});
export type TcpEntry = typeof TcpEntrySchema.Type;

const RecordingFileSchema = Schema.Struct({
  format: Schema.Literal("isagentready-scan-recording"),
  format_version: Schema.Literal(1),
  url: Schema.String,
  outcome: Schema.Literals(["ok", "error"]),
  http: Schema.Array(HttpEntrySchema),
  dns: Schema.Array(DnsEntrySchema),
  tcp: Schema.Array(TcpEntrySchema),
});
type RecordingFile = typeof RecordingFileSchema.Type;

/** A loaded recording: the entries and the body files. */
export interface Recording {
  readonly directory: string;
  readonly file: RecordingFile;
  /** The bytes of a body file, checked against its SHA-256. */
  readonly body: (sha256: string) => Effect.Effect<Uint8Array, RecordingError>;
}

export class RecordingError extends Schema.TaggedError<RecordingError>()(
  "@isagentready/outbound-transport/RecordingError",
  { directory: Schema.String, reason: Schema.String },
) {}

const hex = (bytes: Uint8Array): string =>
  Arr.join(
    Array.from(bytes, (byte) => Str.padStart(byte.toString(16), 2, "0")),
    "",
  );

/** The lowercase hexadecimal SHA-256 of `bytes`: the name of a body file. */
export const sha256 = (bytes: Uint8Array): Effect.Effect<string> =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", Uint8Array.from(bytes))).pipe(
    Effect.map((digest) => hex(new Uint8Array(digest))),
  );

/** Reads `recording.json` of a recording directory. */
export const loadRecording = (
  directory: string,
): Effect.Effect<Recording, RecordingError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const fail = (reason: string): RecordingError => new RecordingError({ directory, reason });
    const text = yield* fs
      .readFileString(path.join(directory, "recording.json"))
      .pipe(Effect.mapError((error) => fail(error.message)));
    const file = yield* Schema.decodeEffect(Schema.fromJsonString(RecordingFileSchema))(text).pipe(
      Effect.mapError((error) => fail(error.message)),
    );
    // A response of 2 MB arrives in about 120 data events, and each event
    // reads its slice of the body file: the file is read and checked once.
    const bodies = new Map<string, Uint8Array>();
    const readBody = (hash: string): Effect.Effect<Uint8Array, RecordingError> =>
      fs.readFile(path.join(directory, "bodies", hash)).pipe(
        Effect.mapError((error) => fail(error.message)),
        Effect.flatMap((bytes) =>
          Effect.flatMap(sha256(bytes), (actual) =>
            actual === hash
              ? Effect.succeed(bytes)
              : Effect.fail(fail(`body ${hash} has the hash ${actual}`)),
          ),
        ),
      );
    const body = (hash: string): Effect.Effect<Uint8Array, RecordingError> =>
      Effect.suspend(() => {
        const known = bodies.get(hash);
        return known === undefined
          ? Effect.tap(readBody(hash), (bytes) => Effect.sync(() => bodies.set(hash, bytes)))
          : Effect.succeed(known);
      });
    return { directory, file, body };
  });

/** The bytes of a recorded header name or value. */
export const recordedBytes = (value: RecordedBytes): Uint8Array =>
  typeof value === "string"
    ? new TextEncoder().encode(value)
    : Uint8Array.from(latin1Bytes(atob(value.base64)));

/** An atom name has no `{`, `%` or space (the recording format, section Terms). */
const isAtomName = (reason: string): boolean => /^[^{% ]+$/.test(reason);

/**
 * The client reason of a recorded term: the rows of the table in section
 * Terms, in order.
 */
export const termReason = (term: Term): ClientReason => {
  if (term.module === "Mint.HTTPError") return new ProtocolReason({ name: term.reason });
  if (isAtomName(term.reason)) return new PosixReason({ name: term.reason });
  if (Str.startsWith(term.reason, "{:tls_alert,") || Str.startsWith(term.reason, "{:bad_cert,")) {
    return new TlsReason({ detail: term.reason });
  }
  return new OtherReason({ detail: term.reason });
};

/** An address in the `inet:ntoa/1` form of the recording. */
export const parseRecordedAddress = (value: string): IpAddress | undefined =>
  parseIpv4Strict(value) ?? parseIpv6Strict(value);

/**
 * The answer of a recorded DNS call: the parsed addresses, a failure, or
 * `onStall` for a call that never finished.
 */
export const dnsAnswer = (
  result: DnsEntry["result"],
  onStall: Effect.Effect<never>,
): Effect.Effect<ReadonlyArray<IpAddress>, ResolverError> => {
  if (result === null) return onStall;
  if (result.result === "error")
    return Effect.fail(new ResolverError({ reason: result.error?.reason ?? "error" }));
  return Effect.succeed(
    Arr.flatMap(result.addresses ?? [], (value) => {
      const parsed = parseRecordedAddress(value);
      return parsed === undefined ? [] : [parsed];
    }),
  );
};
