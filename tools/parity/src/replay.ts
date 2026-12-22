/**
 * The replay of one scan recording (docs/development/scan-recording-format.md).
 *
 * The replay answers at the seams of the outbound transport: the HTTP client,
 * the DNS resolver and the TCP probe (`lib/outbound-transport/replay`). The
 * Elixir recorder records at the same seams. Above the seams the production
 * code runs: the pinned transport of `lib/outbound-transport` (address
 * policy, redirects, retries, the body limit, gzip), the adapter of the scan
 * runner, and the fetcher of the scanner. A replay therefore needs no copy of
 * the transport rules, and it tests the code that `pnpm scan` and the scan
 * runner use.
 *
 * The random values and the clock readings of the recording replay by label,
 * in order. A call that stalled in the recorded scan interrupts its caller,
 * as the deadline of the Elixir scan stopped it.
 */
import { outboundTransportLayer } from "@isagentready/outbound-transport";
import type { HttpClient } from "@isagentready/outbound-transport/http-client";
import type { IpAddress } from "@isagentready/outbound-transport/ip-address";
import type { Resolver } from "@isagentready/outbound-transport/resolver";
import type { TcpProbe } from "@isagentready/outbound-transport/tcp-probe";
import {
  loadRecording,
  type RecordingError,
} from "@isagentready/outbound-transport/replay/recording";
import { makeReplay, type ReplayReport } from "@isagentready/outbound-transport/replay";
import { scannerTransportLayer } from "@isagentready/scan-runner/transport-adapter";
import { defaultFetcherConfig, type Fetcher, fetcherLayer } from "@isagentready/scanner/fetcher";
import { decodeUtf8 } from "@isagentready/scanner/utf8";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "@isagentready/scanner/json";
import type { NondeterminismShape } from "@isagentready/scanner/nondeterminism";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import { canonicalJson } from "./compare.ts";

type JsonObject = Readonly<Record<string, JsonValue>>;

/** One loaded recording, ready to scan. */
export interface ReplaySession {
  readonly url: string;
  readonly methodologyVersion: string;
  readonly outcome: "ok" | "error";
  /** The recorded result (`result.json`), or `undefined` for a failed scan. */
  readonly result: JsonObject | undefined;
  /** The recorded error (`error.json`), or `undefined` for a completed scan. */
  readonly error: JsonObject | undefined;
  /** The scanner fetcher on the production transport, on the replay seams. */
  readonly fetcher: Layer.Layer<Fetcher>;
  readonly nondeterminism: NondeterminismShape;
  /** The misses, the header differences and the stalled calls of the replay so far. */
  readonly report: Effect.Effect<ReplayReport>;
}

const objectOf = (text: string): JsonObject | undefined => {
  const decoded = decodeJson(text);
  return Result.isSuccess(decoded) && isJsonObject(decoded.success) ? decoded.success : undefined;
};

/** A `label` and `value` pair of the `random` or `clock` list. */
const labelled = (entry: JsonValue): ReadonlyArray<readonly [string, string | number]> => {
  const label = isJsonObject(entry) ? entry["label"] : undefined;
  const value = isJsonObject(entry) ? entry["value"] : undefined;
  return typeof label === "string" && (typeof value === "string" || typeof value === "number")
    ? [[label, value]]
    : [];
};

/** The random values and clock readings of `recording.json`, as queues by label. */
const recordedNondeterminism = (raw: JsonObject): NondeterminismShape => {
  const queues = new Map<string, Array<string | number>>();
  for (const list of [raw["random"], raw["clock"]]) {
    for (const [label, value] of Arr.flatMap(isJsonArray(list) ? list : [], labelled)) {
      queues.set(label, [...(queues.get(label) ?? []), value]);
    }
  }
  const next = (label: string): string | number | undefined => queues.get(label)?.shift();
  return {
    randomToken: (label) => Effect.sync(() => String(next(label) ?? "replay-miss")),
    monotonicMillis: (label) => Effect.sync(() => Number(next(label) ?? 0)),
  };
};

/** The settings of a replay that the recording does not hold. */
export interface ReplayOptions {
  /** Addresses that pass the address policy: only for a local fixture site. */
  readonly trustedAddresses?: ReadonlyArray<IpAddress>;
  /** The body limit of the fetcher, when the recorded scan used another limit. */
  readonly maxBodySize?: number;
  /** The `exactHeaders` of the replay seams. */
  readonly exactHeaders?: ReadonlyArray<string>;
}

/**
 * The key of a request body for the replay: its JSON value without key
 * order, or its text when it is not JSON. A POST of the scanner sends JSON.
 */
const jsonBodyKey = (body: Uint8Array): string => {
  const text = decodeUtf8(body) ?? `${body.length} bytes that are not UTF-8`;
  const decoded = decodeJson(text);
  return Result.isSuccess(decoded) ? `json ${canonicalJson(decoded.success)}` : `text ${text}`;
};

/** The scanner fetcher on the production transport and adapter, over `seams`. */
const productionFetcher = <E, R>(
  seams: Layer.Layer<HttpClient | Resolver | TcpProbe, E, R>,
  options: ReplayOptions = {},
): Layer.Layer<Fetcher, E, R> =>
  fetcherLayer({
    ...defaultFetcherConfig,
    ...(options.maxBodySize === undefined ? {} : { maxBodySize: options.maxBodySize }),
  }).pipe(
    Layer.provide(scannerTransportLayer({ trustedAddresses: options.trustedAddresses ?? [] })),
    Layer.provide(outboundTransportLayer),
    Layer.provide(seams),
  );

/** Loads the recording in `directory` and builds its replay. */
export const replaySession = (
  directory: string,
  options: ReplayOptions = {},
): Effect.Effect<ReplaySession, RecordingError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const recording = yield* loadRecording(directory);
    const read = (name: string): Effect.Effect<JsonObject | undefined> =>
      fs.readFileString(path.join(directory, name)).pipe(
        Effect.map(objectOf),
        Effect.orElseSucceed(() => undefined),
      );
    const raw = (yield* read("recording.json")) ?? {};
    const recorded = new Map<string, Uint8Array>();
    for (const entry of recording.file.http) {
      const hash = entry.request.body?.sha256;
      if (hash !== undefined && !recorded.has(hash)) {
        recorded.set(hash, yield* recording.body(hash));
      }
    }
    const replay = makeReplay(recording, {
      stall: "interrupt",
      bodyMatch: { key: jsonBodyKey, recorded },
      ...(options.exactHeaders === undefined ? {} : { exactHeaders: options.exactHeaders }),
    });
    return {
      url: recording.file.url,
      methodologyVersion:
        typeof raw["methodology_version"] === "string" ? raw["methodology_version"] : "",
      outcome: recording.file.outcome === "ok" ? "ok" : "error",
      result: yield* read("result.json"),
      error: yield* read("error.json"),
      fetcher: productionFetcher(replay.layer, options),
      nondeterminism: recordedNondeterminism(raw),
      report: replay.report,
    };
  });
