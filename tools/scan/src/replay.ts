/**
 * Replay helper for scan CLI commands and tests using scan recordings.
 */
import { outboundTransportLayer } from "@isagentready/outbound-transport";
import type { HttpClient } from "@isagentready/outbound-transport/http-client";
import type { IpAddress } from "@isagentready/outbound-transport/ip-address";
import { makeReplay, type ReplayReport } from "@isagentready/outbound-transport/replay";
import {
  loadRecording,
  type RecordingError,
} from "@isagentready/outbound-transport/replay/recording";
import type { Resolver } from "@isagentready/outbound-transport/resolver";
import type { TcpProbe } from "@isagentready/outbound-transport/tcp-probe";
import { scannerTransportLayer } from "@isagentready/scan-runner/transport-adapter";
import { defaultFetcherConfig, type Fetcher, fetcherLayer } from "@isagentready/scanner/fetcher";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "@isagentready/scanner/json";
import { Nondeterminism, type NondeterminismShape } from "@isagentready/scanner/nondeterminism";
import { decodeUtf8 } from "@isagentready/scanner/utf8";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Path from "effect/Path";
import * as Rec from "effect/Record";
import * as References from "effect/References";
import * as Result from "effect/Result";
import * as Str from "effect/String";

type JsonObject = Readonly<Record<string, JsonValue>>;

/** One loaded recording, ready to scan. */
interface ReplaySession {
  readonly url: string;
  readonly methodologyVersion: string;
  /** The scanner fetcher on the production transport, on the replay seams. */
  readonly fetcher: Layer.Layer<Fetcher>;
  readonly nondeterminism: NondeterminismShape;
  readonly report: Effect.Effect<ReplayReport>;
}

const keysOf = (value: { readonly [key: string]: JsonValue }): ReadonlyArray<string> =>
  Rec.keys(value);

const canonicalJson = (value: JsonValue): string => {
  if (isJsonArray(value)) {
    return `[${Arr.join(Arr.map(value, canonicalJson), ",")}]`;
  }
  if (isJsonObject(value)) {
    const keys = Arr.sort(keysOf(value), Order.String);
    return `{${Arr.join(
      Arr.map(keys, (key) => `${canonicalJson(key)}:${canonicalJson(value[key] ?? null)}`),
      ",",
    )}}`;
  }
  return typeof value === "string"
    ? `"${Str.replace(Str.replace(value, /\\/g, "\\\\"), /"/g, '\\"')}"`
    : String(value);
};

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

export interface ReplayOptions {
  readonly trustedAddresses?: ReadonlyArray<IpAddress>;
  readonly maxBodySize?: number;
  readonly exactHeaders?: ReadonlyArray<string>;
}

const jsonBodyKey = (body: Uint8Array): string => {
  const text = decodeUtf8(body) ?? `${body.length} bytes that are not UTF-8`;
  const decoded = decodeJson(text);
  return Result.isSuccess(decoded) ? `json ${canonicalJson(decoded.success)}` : `text ${text}`;
};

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

/** Runs a scan effect against a loaded replay session without logs. */
export const inReplay =
  (session: ReplaySession) =>
  <A, E>(scanEffect: Effect.Effect<A, E, Fetcher>): Effect.Effect<Exit.Exit<Result.Result<A, E>>> =>
    scanEffect.pipe(
      Effect.provide(session.fetcher),
      Effect.provideService(Nondeterminism, session.nondeterminism),
      Effect.provideService(References.MinimumLogLevel, "None"),
      Effect.result,
      Effect.exit,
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
      fetcher: productionFetcher(replay.layer, options),
      nondeterminism: recordedNondeterminism(raw),
      report: replay.report,
    };
  });
