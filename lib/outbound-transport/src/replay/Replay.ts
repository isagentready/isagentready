/**
 * The replay implementations of the three seams. Each answers a call from a
 * recording, by the rules of section "Replay rules" of
 * `docs/development/scan-recording-format.md`. A replay never opens a socket
 * and never sends a DNS query.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { bytesText } from "../Bytes.ts";
import {
  type ClientReason,
  type Connection,
  HttpClient,
  HttpClientError,
  OtherReason,
  PosixReason,
  type RequestHeader,
  type RequestSpec,
  type ResponseEvent,
} from "../HttpClient.ts";
import { format, type IpAddress } from "../IpAddress.ts";
import { Resolver, ResolverError } from "../Resolver.ts";
import { TcpProbe, TcpProbeError } from "../TcpProbe.ts";
import {
  type HttpEntry,
  type RecordedBytes,
  type RecordedEvent,
  recordedBytes,
  type Recording,
  type RecordingError,
  type TcpEntry,
  sha256,
  type Term,
  termReason,
  dnsAnswer,
} from "./Recording.ts";

/** A call that the recording does not hold. */
export interface ReplayMiss {
  readonly kind: "http" | "dns" | "tcp";
  readonly key: string;
}

/** An HTTP attempt with other request headers than the recorded attempt. */
export interface HeaderDifference {
  readonly id: number;
  readonly recorded: ReadonlyArray<RequestHeader>;
  readonly sent: ReadonlyArray<RequestHeader>;
}

/** One attempt of the transport and the recorded entry that answered it. */
export interface ReplayedAttempt {
  readonly spec: RequestSpec;
  readonly entry: HttpEntry | undefined;
}

export interface ReplayReport {
  readonly attempts: ReadonlyArray<ReplayedAttempt>;
  readonly misses: ReadonlyArray<ReplayMiss>;
  readonly headerDifferences: ReadonlyArray<HeaderDifference>;
  readonly stalled: ReadonlyArray<string>;
  readonly unused: { readonly http: number; readonly dns: number; readonly tcp: number };
}

/** What a stalled call does: wait forever (as the Elixir replay), or interrupt the caller. */
export type StallMode = "never" | "interrupt";

/**
 * How a request body matches a recorded body: by its bytes (the rule of the
 * recording format), or by a key that the caller computes, for example the
 * JSON value without key order. A replay of another scanner needs the second
 * rule: the Elixir JSON encoder orders the keys of a small map by atom index,
 * so the bytes of a JSON payload can differ while the value is the same.
 */
export interface BodyMatch {
  /** The key of a request body. */
  readonly key: (body: Uint8Array) => string;
  /** The recorded request bodies, by SHA-256. */
  readonly recorded: ReadonlyMap<string, Uint8Array>;
}

export interface ReplayOptions {
  readonly stall?: StallMode;
  readonly bodyMatch?: BodyMatch;
  /**
   * Lower case names of headers that a request and its recorded request must
   * have with the same values. Without them, a request can get the answer of
   * a recorded request with other headers, and the report shows the difference.
   */
  readonly exactHeaders?: ReadonlyArray<string>;
}

export interface Replay {
  readonly client: HttpClient["Service"];
  readonly probe: TcpProbe["Service"];
  readonly layer: Layer.Layer<HttpClient | Resolver | TcpProbe>;
  readonly report: Effect.Effect<ReplayReport>;
}

const text = (value: RecordedBytes): string => bytesText(recordedBytes(value));

const recordedHeaders = (entry: HttpEntry): ReadonlyArray<RequestHeader> =>
  Arr.map(entry.request.headers, ([name, value]) => [text(name), text(value)] as const);

const sameHeaders = (
  left: ReadonlyArray<RequestHeader>,
  right: ReadonlyArray<RequestHeader>,
): boolean =>
  left.length === right.length &&
  Arr.every(
    left,
    ([name, value], index) => right[index]?.[0] === name && right[index]?.[1] === value,
  );

/** The headers with one of `names`, in lower case. */
const headersNamed = (
  headers: ReadonlyArray<RequestHeader>,
  names: ReadonlyArray<string>,
): ReadonlyArray<RequestHeader> =>
  Arr.flatMap(headers, ([name, value]): ReadonlyArray<RequestHeader> => {
    const lower = Str.toLowerCase(name);
    return Arr.contains(names, lower) ? [[lower, value]] : [];
  });

/** `scheme://` + the host header + the path: the `url` field of an HTTP entry. */
export const requestUrl = (spec: RequestSpec): string => {
  const host = Arr.findFirst(spec.headers, ([name]) => name === "host");
  return `${spec.scheme}://${host._tag === "Some" ? host.value[1] : ""}${spec.path}`;
};

const httpKey = (method: string, url: string, bodyHash: string | null): string =>
  `${method} ${url} ${bodyHash ?? "-"}`;

/** The reason of a recorded `raise`: a raised `Mint.TransportError` keeps its reason. */
const raisedReason = (term: Term): ClientReason =>
  term.module === "Mint.TransportError"
    ? termReason(term)
    : new OtherReason({ detail: term.inspect });

const unknownError = (): ClientReason => new OtherReason({ detail: "error" });

/** The reason of a failed recorded open: a term, or a raised exception. */
const openReason = (result: NonNullable<HttpEntry["open"]>): ClientReason => {
  const term = result.error;
  if (term === undefined) return unknownError();
  return result.result === "raise" ? raisedReason(term) : termReason(term);
};

/** A recorded `data` event: a slice of the response body file. */
const dataEvent = (
  recording: Recording,
  entry: HttpEntry,
  event: RecordedEvent,
): Effect.Effect<ResponseEvent, RecordingError> => {
  const reference = entry.response_body;
  if (reference === null) return Effect.succeed({ type: "data", data: new Uint8Array(0) });
  const offset = event.offset ?? 0;
  const end = offset + (event.size ?? 0);
  return Effect.map(recording.body(reference.sha256), (bytes) => ({
    type: "data",
    data: bytes.subarray(offset, end),
  }));
};

const statusEvent = (event: RecordedEvent): ResponseEvent => ({
  type: "status",
  status: event.status ?? 0,
});

const headersEvent = (event: RecordedEvent): ResponseEvent => ({
  type: "headers",
  headers: Arr.map(
    event.headers ?? [],
    ([name, value]) => [text(name), recordedBytes(value)] as const,
  ),
});

const errorEvent = (event: RecordedEvent): ResponseEvent => ({
  type: "error",
  reason: event.error === undefined ? unknownError() : termReason(event.error),
});

/** One recorded event as a client event. */
const replayEvent = (
  recording: Recording,
  entry: HttpEntry,
  event: RecordedEvent,
): Effect.Effect<ResponseEvent, RecordingError> => {
  switch (event.type) {
    case "status":
      return Effect.succeed(statusEvent(event));
    case "headers":
      return Effect.succeed(headersEvent(event));
    case "data":
      return dataEvent(recording, entry, event);
    case "error":
      return Effect.succeed(errorEvent(event));
    case "done":
    case "other":
      return Effect.succeed({ type: event.type });
  }
};

/**
 * Builds the replay of `recording`. The HTTP client follows the request
 * group rule: the first attempt of a transport request takes the first
 * unused entry of its key with `attempt` 0 and binds the request to the
 * `request_number` of that entry. Later attempts of the request take entries
 * of that number.
 */
export const makeReplay = (recording: Recording, options: ReplayOptions = {}): Replay => {
  const file = recording.file;
  const usedHttp = new Set<number>();
  const usedDns = new Set<number>();
  const usedTcp = new Set<number>();
  const bound = new Map<number, number>();
  const attempts: Array<ReplayedAttempt> = [];
  const misses: Array<ReplayMiss> = [];
  const headerDifferences: Array<HeaderDifference> = [];
  const stalled: Array<string> = [];

  const stall = (what: string): Effect.Effect<never> =>
    Effect.suspend(() => {
      stalled.push(what);
      return options.stall === "interrupt" ? Effect.interrupt : Effect.never;
    });

  const events = (
    entry: HttpEntry,
    recorded: ReadonlyArray<RecordedEvent>,
  ): Effect.Effect<ReadonlyArray<ResponseEvent>, RecordingError> =>
    Effect.forEach(recorded, (event) => replayEvent(recording, entry, event));

  const connection = (entry: HttpEntry): Connection => {
    let next = 0;
    return {
      recv: () =>
        Effect.suspend(() => {
          const recv = entry.recvs[next];
          next += 1;
          if (recv === undefined) return stall(`http ${entry.id} read ${next - 1}`);
          if (recv.result === "error") {
            return Effect.fail(
              new HttpClientError({
                stage: "recv",
                reason:
                  recv.error === undefined
                    ? new OtherReason({ detail: "error" })
                    : termReason(recv.error),
              }),
            );
          }
          return events(entry, recv.events ?? []).pipe(Effect.orDie);
        }),
      close: Effect.void,
    };
  };

  /** The body key of a recorded entry: its SHA-256, or the key of `bodyMatch`. */
  const recordedBodyKey = (entry: HttpEntry): string | null => {
    const hash = entry.request.body?.sha256 ?? null;
    const bytes = hash === null ? undefined : options.bodyMatch?.recorded.get(hash);
    return bytes === undefined || options.bodyMatch === undefined
      ? hash
      : options.bodyMatch.key(bytes);
  };

  const choose = (spec: RequestSpec, key: string): HttpEntry | undefined => {
    const group = bound.get(spec.exchange.request);
    const sent = spec.headers;
    const exact = options.exactHeaders ?? [];
    const allowed = Arr.filter(
      file.http,
      (entry) =>
        !usedHttp.has(entry.id) &&
        httpKey(entry.request.method, entry.request.url, recordedBodyKey(entry)) === key &&
        sameHeaders(headersNamed(recordedHeaders(entry), exact), headersNamed(sent, exact)) &&
        (spec.exchange.attempt === 0 || group === undefined
          ? entry.attempt === 0
          : entry.request_number === group),
    );
    const sameHeaderEntry = Arr.findFirst(allowed, (entry) =>
      sameHeaders(recordedHeaders(entry), sent),
    );
    return sameHeaderEntry._tag === "Some" ? sameHeaderEntry.value : allowed[0];
  };

  /** Records the attempt, binds the request group and compares the headers. */
  const take = (spec: RequestSpec, entry: HttpEntry): void => {
    usedHttp.add(entry.id);
    if (spec.exchange.attempt === 0) bound.set(spec.exchange.request, entry.request_number);
    const recorded = recordedHeaders(entry);
    if (!sameHeaders(recorded, spec.headers)) {
      headerDifferences.push({ id: entry.id, recorded, sent: spec.headers });
    }
  };

  /** The recorded open result: a connection, a failure, or a stall. */
  const opened = (entry: HttpEntry): Effect.Effect<Connection, HttpClientError> => {
    const result = entry.open;
    if (result === null) return stall(`http ${entry.id} open`);
    if (result.result === "ok") return Effect.succeed(connection(entry));
    return Effect.fail(
      new HttpClientError({ stage: result.stage ?? "connect", reason: openReason(result) }),
    );
  };

  const open = (spec: RequestSpec): Effect.Effect<Connection, HttpClientError> =>
    Effect.gen(function* () {
      const bodyHash =
        spec.body === null
          ? null
          : options.bodyMatch === undefined
            ? yield* sha256(spec.body)
            : options.bodyMatch.key(spec.body);
      const key = httpKey(spec.method, requestUrl(spec), bodyHash);
      const entry = choose(spec, key);
      attempts.push({ spec, entry });
      if (entry === undefined) {
        misses.push({ kind: "http", key });
        return yield* new HttpClientError({
          stage: "connect",
          reason: new PosixReason({ name: "replay_miss" }),
        });
      }
      take(spec, entry);
      return yield* opened(entry);
    });

  /**
   * The answer of a lookup. Each recorded answer of a host and a family is used one time, in
   * the recorded order. A lookup after the last one is a miss, because the recording does not
   * hold it. It still gets the last answer that finished: a request that the recording does not
   * hold also resolves its host, so the answers can run out before the recorded requests do.
   */
  const resolve = (
    host: string,
    family: "inet" | "inet6",
  ): Effect.Effect<ReadonlyArray<IpAddress>, ResolverError> =>
    Effect.suspend(() => {
      const answers = Arr.filter(
        file.dns,
        (entry) => entry.host === host && entry.family === family,
      );
      const unused = Arr.findFirst(answers, (entry) => !usedDns.has(entry.id));
      if (unused._tag === "Some") {
        usedDns.add(unused.value.id);
        return dnsAnswer(unused.value.result, stall(`dns ${unused.value.id}`));
      }
      misses.push({ kind: "dns", key: `${host} ${family}` });
      const finished = Arr.findLast(answers, (entry) => entry.result !== null);
      return finished._tag === "Some"
        ? dnsAnswer(finished.value.result, stall(`dns ${finished.value.id}`))
        : Effect.fail(new ResolverError({ reason: "replay_miss" }));
    });

  const takeTcp = (address: string, port: number): TcpEntry | undefined =>
    Arr.findFirst(
      file.tcp,
      (entry) => !usedTcp.has(entry.id) && entry.address === address && entry.port === port,
    ).pipe((found) => (found._tag === "Some" ? found.value : undefined));

  const probe = (target: IpAddress, port: number): Effect.Effect<void, TcpProbeError> =>
    Effect.suspend(() => {
      const entry = takeTcp(format(target), port);
      if (entry === undefined) {
        misses.push({ kind: "tcp", key: `${format(target)} ${port}` });
        return Effect.fail(new TcpProbeError({ reason: "replay_miss" }));
      }
      usedTcp.add(entry.id);
      const result = entry.result;
      if (result === null) return stall(`tcp ${entry.id}`);
      return result.result === "ok"
        ? Effect.void
        : Effect.fail(new TcpProbeError({ reason: result.error?.reason ?? "error" }));
    });

  const client = HttpClient.of({ open });
  const tcpProbe = TcpProbe.of({ probe: (target, port) => probe(target, port) });
  const layer = Layer.mergeAll(
    Layer.succeed(HttpClient)(client),
    Layer.succeed(Resolver)(Resolver.of({ resolve })),
    Layer.succeed(TcpProbe)(tcpProbe),
  );

  const report = Effect.sync((): ReplayReport => ({
    attempts: [...attempts],
    misses: [...misses],
    headerDifferences: [...headerDifferences],
    stalled: [...stalled],
    unused: {
      http: file.http.length - usedHttp.size,
      dns: file.dns.length - usedDns.size,
      tcp: file.tcp.length - usedTcp.size,
    },
  }));

  return { client, probe: tcpProbe, layer, report };
};
