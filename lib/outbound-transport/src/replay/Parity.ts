/**
 * The parity check of the transport against a recording of the Elixir
 * transport. For each recorded transport request (one `request_number`),
 * the check runs `request` with the same URL, method, caller headers and
 * body on the replay seams. It then compares each attempt that the port
 * makes with the recorded attempts: the order, the method, the URL, the
 * pinned address and port, and the request headers.
 *
 * The recording does not hold the options of a request. The check tries the
 * options that the Elixir fetcher uses, in a fixed order, and reports the
 * first set that gives the recorded attempts.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import { bytesText } from "../Bytes.ts";
import { HttpClient, type RequestHeader } from "../HttpClient.ts";
import {
  type Method,
  OutboundTransport,
  outboundTransportLayer,
  type TransportOptions,
} from "../OutboundTransport.ts";
import { Resolver, ResolverError } from "../Resolver.ts";
import { TcpProbe } from "../TcpProbe.ts";
import {
  dnsAnswer,
  type HttpEntry,
  parseRecordedAddress,
  recordedBytes,
  type Recording,
  type RecordingError,
} from "./Recording.ts";
import { makeReplay, type ReplayedAttempt, requestUrl } from "./Replay.ts";

/** The options of one try. The Elixir fetcher uses these combinations. */
interface OptionSet {
  readonly name: string;
  readonly maxRetries: number;
  readonly sameOrigin: boolean;
}

const optionSets: ReadonlyArray<OptionSet> = [
  { name: "retry", maxRetries: 1, sameOrigin: false },
  { name: "no retry", maxRetries: 0, sameOrigin: false },
  { name: "retry, same origin", maxRetries: 1, sameOrigin: true },
  { name: "no retry, same origin", maxRetries: 0, sameOrigin: true },
];

/** One difference between a port attempt and a recorded attempt. */
interface AttemptDifference {
  readonly index: number;
  readonly field: "count" | "method" | "url" | "address" | "port" | "headers";
  readonly recorded: string;
  readonly port: string;
}

interface RequestResult {
  readonly requestNumber: number;
  readonly method: string;
  readonly url: string;
  /** The option set that gave the recorded attempts, or `null` when none did. */
  readonly optionSet: string | null;
  readonly recordedAttempts: number;
  /** The differences of the first option set, when no option set matched. */
  readonly differences: ReadonlyArray<AttemptDifference>;
}

export interface RecordingResult {
  readonly directory: string;
  readonly requests: ReadonlyArray<RequestResult>;
}

const text = (value: Parameters<typeof recordedBytes>[0]): string =>
  bytesText(recordedBytes(value));

const headersOf = (entry: HttpEntry): ReadonlyArray<RequestHeader> =>
  Arr.map(entry.request.headers, ([name, value]) => [text(name), text(value)] as const);

const headerText = (headers: ReadonlyArray<RequestHeader>): string =>
  Arr.join(
    Arr.map(headers, ([name, value]) => `${name}: ${value}`),
    " | ",
  );

/**
 * The caller headers of a request: the recorded headers without the prefix
 * that the transport adds (`content-length` of a POST, `host`,
 * `accept-encoding: identity`).
 */
export const callerHeaders = (entry: HttpEntry): ReadonlyArray<RequestHeader> => {
  const headers = headersOf(entry);
  const withoutLength =
    entry.request.method === "POST" && headers[0]?.[0] === "content-length"
      ? Arr.drop(headers, 1)
      : headers;
  const [host, encoding, ...rest] = withoutLength;
  return host?.[0] === "host" && encoding?.[0] === "accept-encoding" && encoding[1] === "identity"
    ? rest
    : withoutLength;
};

const isMethod = (value: string): value is Method =>
  value === "GET" || value === "HEAD" || value === "OPTIONS" || value === "POST";

/** The differences between the attempts of the port and the recorded attempts. */
const compareAttempts = (
  recorded: ReadonlyArray<HttpEntry>,
  attempts: ReadonlyArray<ReplayedAttempt>,
): ReadonlyArray<AttemptDifference> => {
  const differences: Array<AttemptDifference> = [];
  if (recorded.length !== attempts.length) {
    differences.push({
      index: -1,
      field: "count",
      recorded: String(recorded.length),
      port: String(attempts.length),
    });
  }
  Arr.forEach(attempts, ({ spec }, index) => {
    const entry = recorded[index];
    if (entry === undefined) return;
    const pairs: ReadonlyArray<readonly [AttemptDifference["field"], string, string]> = [
      ["method", entry.request.method, spec.method],
      ["url", entry.request.url, requestUrl(spec)],
      ["address", entry.request.address, spec.address],
      ["port", String(entry.request.port), String(spec.port)],
      ["headers", headerText(headersOf(entry)), headerText(spec.headers)],
    ];
    for (const [field, expected, actual] of pairs) {
      if (expected !== actual) differences.push({ index, field, recorded: expected, port: actual });
    }
  });
  return differences;
};

/**
 * A resolver for one request: the answer of a query is the last recorded
 * answer for the host and the family before the next recorded attempt of the
 * request. The Elixir transport resolves each hop just before its attempt.
 */
const groupResolver = (recording: Recording, nextAttemptId: () => number): Layer.Layer<Resolver> =>
  Layer.succeed(Resolver)(
    Resolver.of({
      resolve: (host, family) =>
        Effect.suspend(() => {
          const before = Arr.filter(
            recording.file.dns,
            (entry) => entry.host === host && entry.family === family && entry.id < nextAttemptId(),
          );
          const entry = before.at(-1);
          if (entry === undefined) return Effect.fail(new ResolverError({ reason: "replay_miss" }));
          return dnsAnswer(entry.result, Effect.interrupt);
        }),
    }),
  );

/** Runs one recorded request with one option set and returns the attempts of the port. */
const runRequest = (
  recording: Recording,
  entries: ReadonlyArray<HttpEntry>,
  optionSet: OptionSet,
): Effect.Effect<ReadonlyArray<ReplayedAttempt>, RecordingError> =>
  Effect.gen(function* () {
    const [first] = entries;
    if (first === undefined || !isMethod(first.request.method)) return [];
    const method = first.request.method;
    const body =
      first.request.body === null
        ? new Uint8Array(0)
        : yield* recording.body(first.request.body.sha256);
    const replay = makeReplay(
      { ...recording, file: { ...recording.file, http: entries, dns: [], tcp: [] } },
      { stall: "interrupt" },
    );
    let opened = 0;
    const counting = Layer.succeed(HttpClient)(
      HttpClient.of({
        open: (spec) =>
          Effect.suspend(() => {
            opened += 1;
            return replay.client.open(spec);
          }),
      }),
    );
    const nextAttemptId = (): number => entries[opened]?.id ?? Number.MAX_SAFE_INTEGER;
    const headers = callerHeaders(first);
    const cors =
      method === "OPTIONS" || Arr.some(headers, ([name]) => Str.toLowerCase(name) === "origin");
    const options: TransportOptions = {
      headers,
      body,
      maxRetries: optionSet.maxRetries,
      maxRedirects: cors ? 0 : 5,
      ...(optionSet.sameOrigin ? { sameOrigin: first.request.url } : {}),
      // A recorded attempt can pass any address; the recording proves that the Elixir policy accepted it.
      trustedAddresses: Arr.flatMap(entries, (entry) => {
        const parsed = parseRecordedAddress(entry.request.address);
        return parsed === undefined ? [] : [parsed];
      }),
    };
    yield* Effect.gen(function* () {
      const transport = yield* OutboundTransport;
      return yield* transport.request(first.request.url, method, options);
    }).pipe(
      Effect.provide(
        outboundTransportLayer.pipe(
          Layer.provide(
            Layer.mergeAll(
              counting,
              groupResolver(recording, nextAttemptId),
              Layer.succeed(TcpProbe)(replay.probe),
            ),
          ),
        ),
      ),
      Effect.exit,
    );
    const report = yield* replay.report;
    return report.attempts;
  });

const byId: Order.Order<HttpEntry> = Order.mapInput(Order.Number, (entry: HttpEntry) => entry.id);

/** The recorded attempts of each transport request, in recording order. */
const requestGroups = (recording: Recording): ReadonlyMap<number, ReadonlyArray<HttpEntry>> => {
  const groups = new Map<number, Array<HttpEntry>>();
  for (const entry of Arr.sort(recording.file.http, byId)) {
    const group = groups.get(entry.request_number);
    if (group === undefined) groups.set(entry.request_number, [entry]);
    else group.push(entry);
  }
  return groups;
};

/** Tries the option sets in order and stops at the first set that gives the recorded attempts. */
const compareRequest = (
  recording: Recording,
  requestNumber: number,
  entries: ReadonlyArray<HttpEntry>,
): Effect.Effect<RequestResult, RecordingError> =>
  Effect.gen(function* () {
    const tries: Array<ReadonlyArray<AttemptDifference>> = [];
    for (const optionSet of optionSets) {
      const differences = compareAttempts(
        entries,
        yield* runRequest(recording, entries, optionSet),
      );
      if (differences.length === 0) return result(requestNumber, entries, optionSet.name, []);
      tries.push(differences);
    }
    return result(requestNumber, entries, null, tries[0] ?? []);
  });

const result = (
  requestNumber: number,
  entries: ReadonlyArray<HttpEntry>,
  optionSet: string | null,
  differences: ReadonlyArray<AttemptDifference>,
): RequestResult => ({
  requestNumber,
  method: entries[0]?.request.method ?? "",
  url: entries[0]?.request.url ?? "",
  optionSet,
  recordedAttempts: entries.length,
  differences,
});

/** Compares every recorded request of `recording` with the port. */
export const compareRecording = (
  recording: Recording,
): Effect.Effect<RecordingResult, RecordingError> =>
  Effect.map(
    Effect.forEach([...requestGroups(recording)], ([requestNumber, entries]) =>
      compareRequest(recording, requestNumber, entries),
    ),
    (requests) => ({ directory: recording.directory, requests }),
  );
