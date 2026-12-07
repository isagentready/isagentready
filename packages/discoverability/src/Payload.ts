/**
 * The pure import checks of `Isagentready.Discoverability`: decode, preflight,
 * secret screen and normalization. Each refusal is the Elixir reason atom.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { byteSize, downcase, trim } from "@isagentready/scanner/elixir";
import { parseIsoDateTime } from "@isagentready/scanner/iso8601";
import { decodeJsonLiterals, JsonNumber } from "@isagentready/scanner/json";
import { decodeUtf8 } from "@isagentready/scanner/utf8";
import { canonicalJson, type Tree, type TreeObject } from "./Canonical.ts";
import { citationUrlOf } from "./Citation.ts";
import type { ImportReason } from "./Errors.ts";
import { containsSecretMaterial, entriesOf, isList, isObject, preflight } from "./Preflight.ts";
import { EVIDENCE_SOURCES, LIMITS, STATUSES } from "./Manifest.ts";
import { probeOf, type Probe } from "./ProbeSets.ts";

/** The largest body that the endpoint reads, as `Plug.Parsers` (`length: 1_000_000`). */
export const maxBodyBytes = 1_000_000;
const maxProviderBytes = 80;
const maxModelBytes = 120;
const maxLocaleBytes = 35;
const maxProvenanceEntries = 20;
const maxTimestampBytes = 64;
const maxFutureMicros = 300_000_000n;

const topKeys = [
  "request_id",
  "schema_version",
  "provider",
  "model",
  "locale",
  "provenance",
  "observations",
] as const;
const observationKeys = [
  "probe_key",
  "status",
  "position",
  "citation_url",
  "answer_summary",
  "evidence_source",
  "evidence",
  "observed_at",
] as const;
const requiredObservationKeys = ["probe_key", "status", "evidence_source", "observed_at"] as const;

/** One normalized observation. */
export interface NormalizedObservation {
  readonly probe: Probe;
  readonly status: (typeof STATUSES)[number];
  readonly position: number | null;
  readonly citationUrl: string | null;
  readonly answerSummary: string | null;
  readonly evidenceSource: string;
  readonly evidence: string | null;
  /** Microseconds since the epoch, as `DateTime.truncate(datetime, :microsecond)`. */
  readonly observedAtMicros: bigint;
}

/** A normalized import. Port of the result of `normalize_payload/2`. */
export interface NormalizedImport {
  readonly requestId: string;
  readonly provider: string;
  readonly model: string;
  readonly locale: string;
  /** The canonical JSON of the provenance. */
  readonly provenanceJson: string;
  readonly observations: Arr.NonEmptyReadonlyArray<NormalizedObservation>;
  /** The canonical JSON of the payload without `request_id`: the text of `content_sha256`. */
  readonly contentJson: string;
}

type Check<A> = Result.Result<A, ImportReason>;

const fail = <A = never>(reason: ImportReason): Check<A> => Result.fail(reason);

const hexPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const hexOf = (bytes: Uint8Array): string =>
  Arr.join(
    Arr.map(Array.from(bytes), (byte) => (byte < 16 ? `0${byte.toString(16)}` : byte.toString(16))),
    "",
  );

/**
 * `Ecto.UUID.cast/1`: the hyphenated hex form in any case, in lower case, or
 * a binary of 16 bytes, written as its hex form.
 */
export const castUuid = (value: Tree | undefined): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }
  if (hexPattern.test(value)) {
    return Str.toLowerCase(value);
  }
  const bytes = new TextEncoder().encode(value);
  if (bytes.length !== 16) {
    return undefined;
  }
  const hex = hexOf(bytes);
  return `${Str.slice(hex, 0, 8)}-${Str.slice(hex, 8, 12)}-${Str.slice(hex, 12, 16)}-${Str.slice(hex, 16, 20)}-${Str.slice(hex, 20)}`;
};

/** Port of `bounded_text/3`: a trimmed text of 1 to `maxBytes` bytes. */
const boundedText = (
  value: Tree | undefined,
  maxBytes: number,
  reason: ImportReason,
): Check<string> => {
  if (typeof value !== "string") {
    return fail(reason);
  }
  const trimmed = trim(value);
  const size = byteSize(trimmed);
  return size >= 1 && size <= maxBytes ? Result.succeed(trimmed) : fail(reason);
};

/** Port of `optional_bounded_text/3`: `null`, or a trimmed text of at most `maxBytes` bytes. */
const optionalText = (
  value: Tree | undefined,
  maxBytes: number,
  reason: ImportReason,
): Check<string | null> => {
  if (value === undefined || value === null) {
    return Result.succeed(null);
  }
  if (typeof value !== "string") {
    return fail(reason);
  }
  const trimmed = trim(value);
  if (byteSize(trimmed) > maxBytes) {
    return fail(reason);
  }
  return Result.succeed(trimmed === "" ? null : trimmed);
};

/** Port of `exact_keys/3`. */
const exactKeys = (
  value: TreeObject,
  allowed: ReadonlyArray<string>,
  required: ReadonlyArray<string>,
): Check<void> => {
  const keys = Rec.keys(value);
  if (Arr.some(keys, (key) => !Arr.contains(allowed, key))) {
    return fail("unknown_key");
  }
  return Arr.every(required, (key) => Rec.has(value, key)) ? Result.void : fail("invalid_payload");
};

const localePattern = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

/** Port of `normalize_locale/1`. */
const localeOf = (value: Tree | undefined): Check<string> =>
  Result.flatMap(boundedText(value, maxLocaleBytes, "invalid_locale"), (locale) =>
    localePattern.test(locale) ? Result.succeed(downcase(locale)) : fail("invalid_locale"),
  );

/** One value of the provenance at a depth. */
interface ProvenanceVisit {
  readonly value: Tree;
  readonly depth: number;
}

/** The children of a provenance value, or `undefined` when the value is refused. */
const provenanceChildren = (visit: ProvenanceVisit): ReadonlyArray<ProvenanceVisit> | undefined => {
  const { value, depth } = visit;
  if (depth > 3) {
    return undefined;
  }
  if (isObject(value)) {
    const entries = entriesOf(value);
    return Arr.every(entries, ([key]) => byteSize(key) >= 1 && byteSize(key) <= 80)
      ? Arr.map(entries, ([, child]) => ({ value: child, depth: depth + 1 }))
      : undefined;
  }
  if (isList(value)) {
    return value.length <= maxProvenanceEntries
      ? Arr.map(value, (child) => ({ value: child, depth: depth + 1 }))
      : undefined;
  }
  return typeof value !== "string" || byteSize(value) <= 500 ? [] : undefined;
};

/**
 * Port of `normalize_provenance/1`: an object of at most 20 entries and 4,000
 * canonical bytes. Values nest to depth 3, lists hold at most 20 entries, keys
 * have 1 to 80 bytes and texts at most 500 bytes.
 */
const provenanceOf = (value: Tree | undefined): Check<string> => {
  if (value === undefined || !isObject(value) || Rec.size(value) > maxProvenanceEntries) {
    return fail("invalid_provenance");
  }
  const json = canonicalJson(value);
  if (byteSize(json) > LIMITS.max_provenance_bytes) {
    return fail("invalid_provenance");
  }
  const stack: Array<ProvenanceVisit> = [{ value, depth: 0 }];
  for (let visit = stack.pop(); visit !== undefined; visit = stack.pop()) {
    const children = provenanceChildren(visit);
    if (children === undefined) {
      return fail("invalid_provenance");
    }
    stack.push(...children);
  }
  return Result.succeed(json);
};

const isStatus = (value: Tree | undefined): value is NormalizedObservation["status"] =>
  typeof value === "string" && Arr.contains(STATUSES, value);

/** Port of `normalize_position/2`: `null`, or an integer 1 to 10,000 of a `found` observation. */
const positionOf = (value: Tree | undefined, status: string): Check<number | null> => {
  if (value === undefined || value === null) {
    return Result.succeed(null);
  }
  if (status !== "found" || !(value instanceof JsonNumber) || value.isFloat) {
    return fail("invalid_position");
  }
  const position = BigInt(value.literal);
  return position >= 1n && position <= 10_000n
    ? Result.succeed(Number(position))
    : fail("invalid_position");
};

/** Port of `normalize_citation_url/4`. */
const citationOf = (
  value: Tree | undefined,
  ownedHost: string,
  probe: Probe,
  status: string,
): Check<string | null> => {
  if (
    (value === undefined || value === null) &&
    (!probe.same_site_citation_required || status !== "found")
  ) {
    return Result.succeed(null);
  }
  const url = typeof value === "string" ? citationUrlOf(value, ownedHost, probe) : undefined;
  return url === undefined ? fail("invalid_citation_url") : Result.succeed(url);
};

/** Port of `normalize_observed_at/1`, with the current time in microseconds. */
const observedAtOf = (value: Tree | undefined, nowMicros: bigint): Check<bigint> => {
  if (typeof value !== "string" || byteSize(value) > maxTimestampBytes) {
    return fail("invalid_observed_at");
  }
  const parsed = parseIsoDateTime(value);
  if (!parsed.ok) {
    return fail("invalid_observed_at");
  }
  return parsed.instant.micros > nowMicros + maxFutureMicros
    ? fail("observed_at_too_far_in_future")
    : Result.succeed(parsed.instant.micros);
};

/** Port of `normalize_observation/3`. The checks run in the Elixir order. */
const observationOf = (
  value: Tree,
  ownedHost: string,
  nowMicros: bigint,
): Check<NormalizedObservation> =>
  Result.gen(function* () {
    if (!isObject(value)) {
      return yield* fail("invalid_observation");
    }
    yield* exactKeys(value, observationKeys, requiredObservationKeys);
    const key = yield* boundedText(value["probe_key"], 80, "invalid_probe_key");
    const probe = yield* Result.fromOption(probeOf(key), () => "unknown_probe_key" as const);
    const status = value["status"];
    if (!isStatus(status)) {
      return yield* fail("invalid_status");
    }
    const position = yield* positionOf(value["position"], status);
    const citationUrl = yield* citationOf(value["citation_url"], ownedHost, probe, status);
    const answerSummary = yield* optionalText(
      value["answer_summary"],
      LIMITS.max_answer_summary_bytes,
      "answer_summary_too_large",
    );
    const evidenceSource = value["evidence_source"];
    if (typeof evidenceSource !== "string" || !Arr.contains(EVIDENCE_SOURCES, evidenceSource)) {
      return yield* fail("invalid_evidence_source");
    }
    const evidence = yield* optionalText(
      value["evidence"],
      LIMITS.max_evidence_bytes,
      "evidence_too_large",
    );
    const observedAtMicros = yield* observedAtOf(value["observed_at"], nowMicros);
    return {
      probe,
      status,
      position,
      citationUrl,
      answerSummary,
      evidenceSource,
      evidence,
      observedAtMicros,
    };
  });

/** Port of `normalize_observations/3` and `ensure_unique_probe_keys/1`. */
const observationsOf = (
  value: Tree | undefined,
  ownedHost: string,
  nowMicros: bigint,
): Check<Arr.NonEmptyReadonlyArray<NormalizedObservation>> =>
  Result.gen(function* () {
    if (value === undefined || !isList(value)) {
      return yield* fail("invalid_observations");
    }
    if (!Arr.isReadonlyArrayNonEmpty(value)) {
      return yield* fail("observations_required");
    }
    if (value.length > LIMITS.max_observations) {
      return yield* fail("too_many_observations");
    }
    const [first, ...rest] = value;
    const head = yield* observationOf(first, ownedHost, nowMicros);
    const tail: Array<NormalizedObservation> = [];
    for (const item of rest) {
      tail.push(yield* observationOf(item, ownedHost, nowMicros));
    }
    const observations: Arr.NonEmptyReadonlyArray<NormalizedObservation> = [head, ...tail];
    const keys = new Set(Arr.map(observations, (observation) => observation.probe.key));
    return keys.size === observations.length ? observations : yield* fail("duplicate_probe_key");
  });

/** Port of `normalize_payload/2`. */
const normalize = (
  payload: TreeObject,
  ownedHost: string,
  nowMicros: bigint,
): Check<NormalizedImport> =>
  Result.gen(function* () {
    yield* exactKeys(payload, topKeys, topKeys);
    const requestId = yield* Result.fromOption(
      Option.fromUndefinedOr(castUuid(payload["request_id"])),
      () => "invalid_request_id" as const,
    );
    if (payload["schema_version"] !== "1") {
      return yield* fail("unsupported_schema_version");
    }
    const provider = yield* boundedText(payload["provider"], maxProviderBytes, "invalid_provider");
    const model = yield* boundedText(payload["model"], maxModelBytes, "invalid_model");
    const locale = yield* localeOf(payload["locale"]);
    const provenanceJson = yield* provenanceOf(payload["provenance"]);
    const observations = yield* observationsOf(payload["observations"], ownedHost, nowMicros);
    const content = Rec.remove(payload, "request_id");
    return {
      requestId,
      provider,
      model,
      locale,
      provenanceJson,
      observations,
      contentJson: canonicalJson(content),
    };
  });

/**
 * The body as `Plug.Parsers` gives it to the controller: a JSON object, or
 * any other JSON value under the key `_json`. An empty body is an empty
 * object, as `Plug.Parsers.JSON` reads it. The endpoint parses the body
 * before the site check, so a refusal here comes first.
 */
export const parseBody = (body: Uint8Array): Check<TreeObject> => {
  if (body.length > maxBodyBytes) {
    return fail("payload_too_large");
  }
  if (body.length === 0) {
    return Result.succeed({});
  }
  const text = decodeUtf8(body);
  const decoded = text === undefined ? undefined : decodeJsonLiterals(text);
  if (decoded === undefined || Result.isFailure(decoded)) {
    return fail("invalid_json");
  }
  const value = decoded.success;
  return Result.succeed(isObject(value) ? value : { _json: value });
};

/**
 * The checks of `import/2` after the site check: preflight, secret screen and
 * normalization. `nowMicros` is the current time in microseconds.
 */
export const checkParams = (
  payload: TreeObject,
  ownedHost: string,
  nowMicros: bigint,
): Check<NormalizedImport> =>
  Result.gen(function* () {
    const refused = preflight(payload);
    if (refused !== undefined) {
      return yield* fail(refused);
    }
    if (containsSecretMaterial(payload)) {
      return yield* fail("secret_material_rejected");
    }
    // `normalize_keys/1` changes atom keys to strings and refuses a repeated
    // key. A decoded JSON object has only string keys, each once.
    return yield* normalize(payload, ownedHost, nowMicros);
  });

/** `parseBody` and then `checkParams`. */
export const checkPayload = (
  body: Uint8Array,
  ownedHost: string,
  nowMicros: bigint,
): Check<NormalizedImport> =>
  Result.flatMap(parseBody(body), (payload) => checkParams(payload, ownedHost, nowMicros));
