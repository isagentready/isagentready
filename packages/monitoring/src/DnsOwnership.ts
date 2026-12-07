/**
 * Ownership proof by a DNS TXT record at `_isagentready.<host>`. Port of
 * `Isagentready.Monitoring.DNSOwnership` and the answer rules of
 * `Isagentready.Monitoring.DNSResolver`.
 *
 * The `DnsResolver` service returns the raw answer section. This module
 * decides, so no implementation of the service can weaken a rule:
 *
 * - Only a TXT record of class IN whose owner name is the exact query name
 *   counts. A CNAME, and a TXT record of the CNAME target, never prove a
 *   name (a proof cannot pass through an alias).
 * - At most 32 answers, 32 chunks per record, 255 bytes per chunk and 1 024
 *   bytes per record.
 * - The value must equal the whole challenge. The challenge binds the
 *   subject id and its version, so the record of an earlier owner or an
 *   earlier version never matches.
 * - A wildcard record does not prove a name: after a match, a random
 *   sibling name `_isagentready-<random>.<host>` must not give the challenge.
 *
 * Where the service runs:
 *
 * - In the Worker: DNS over HTTPS (`application/dns-json`) to two fixed
 *   resolvers. `parseDnsJson` decodes each response. The Worker gives an
 *   answer only when both answers agree. The resolver hosts are fixed
 *   configuration, not values from a user.
 * - In the scan-runner container: the system resolver of Node.
 *
 * The domain never caches an answer. A recursive resolver can cache an
 * answer up to its TTL; see the open questions in monitoring-domain.md.
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Encoding from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { utf8 } from "./Crypto.ts";
import type { ProofFailureReason } from "./Errors.ts";
import { parseJson } from "./Json.ts";

const MAX_ANSWERS = 32;
const MAX_CHUNKS = 32;
const MAX_CHUNK_BYTES = 255;
const MAX_ANSWER_BYTES = 1024;
const MAX_LABELS = 127;
const MAX_NAME_BYTES = 253;
/** The timeout of one lookup. Port of `@timeout_ms`. */
export const DNS_TIMEOUT_MS = 3000;

const TXT = 16;
const IN = 1;

/** One resource record of an answer section. `data` holds the TXT chunks. */
export interface DnsRecord {
  readonly name: string;
  readonly type: number;
  /** 1 for IN. DNS over HTTPS JSON has no class; it answers class IN only. */
  readonly class: number;
  readonly data: ReadonlyArray<Uint8Array>;
}

/** The answer of one TXT query. */
export interface DnsAnswer {
  readonly rcode: "noerror" | "nxdomain" | "servfail" | "refused" | "other";
  readonly records: ReadonlyArray<DnsRecord>;
}

/** The failures of a lookup. Port of the reasons of `DNSResolver`. */
export type DnsLookupError =
  | "timeout"
  | "nxdomain"
  | "resolver_failure"
  | "resolver_disagreement"
  | "malformed_response"
  | "too_many_answers"
  | "answer_too_large"
  | "too_many_chunks"
  | "invalid_record_name";

/**
 * A lookup that the service could not complete. `resolver_disagreement`
 * means that two independent resolvers gave different answers, so no
 * answer is trusted.
 */
export class DnsLookupFailed extends Schema.TaggedError<DnsLookupFailed>()(
  "@isagentready/monitoring/DnsLookupFailed",
  { reason: Schema.Literals(["timeout", "resolver_failure", "resolver_disagreement"]) },
) {}

/** The resolver of TXT records. It applies `DNS_TIMEOUT_MS` and follows no alias itself. */
export class DnsResolver extends Context.Service<
  DnsResolver,
  { readonly lookupTxt: (name: string) => Effect.Effect<DnsAnswer, DnsLookupFailed> }
>()("@isagentready/monitoring/DnsResolver") {
  /** A resolver over fixed answers by name, for tests. A missing name is NXDOMAIN. */
  static readonly fixed = (
    answers: ReadonlyMap<string, DnsAnswer | DnsLookupFailed>,
  ): Layer.Layer<DnsResolver> =>
    Layer.succeed(DnsResolver, {
      lookupTxt: (name) => {
        const answer = answers.get(name);
        if (answer === undefined) {
          return Effect.succeed({ rcode: "nxdomain", records: [] });
        }
        return Schema.is(DnsLookupFailed)(answer) ? Effect.fail(answer) : Effect.succeed(answer);
      },
    });
}

// ── Names ──────────────────────────────────────────────────────────────

const SEPARATORS = [".", "。", "．", "｡"];
const PROBE_SUFFIX = ".invalid";

/** One label in its ASCII form (UTS 46 through the WHATWG host parser), or `undefined`. */
const encodeLabel = (label: string): string | undefined => {
  if (label === "" || Arr.some(SEPARATORS, (separator) => Str.includes(separator)(label))) {
    return undefined;
  }
  // The suffix keeps a numeric label from becoming an IPv4 address.
  const candidate = `https://${label}${PROBE_SUFFIX}/`;
  if (!URL.canParse(candidate)) {
    return undefined;
  }
  const host = new URL(candidate).hostname;
  if (!Str.endsWith(PROBE_SUFFIX)(host)) {
    return undefined;
  }
  const encoded = Str.slice(host, 0, host.length - PROBE_SUFFIX.length);
  return encoded === "" || Arr.some(SEPARATORS, (separator) => Str.includes(separator)(encoded))
    ? undefined
    : encoded;
};

const LABEL = /^(?:_isagentready(?:-[a-f0-9]{16})?|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)$/;

/** True for a query name within the DNS limits. Port of `valid_name?/1`. */
const isValidName = (name: string): boolean => {
  const labels = Str.split(".")(name);
  return (
    name !== "" &&
    utf8(name).length <= MAX_NAME_BYTES &&
    labels.length <= MAX_LABELS &&
    Arr.every(labels, (label) => label.length >= 1 && label.length <= 63 && LABEL.test(label))
  );
};

/** The host of a domain in lower-case ASCII, or `undefined`. Port of `normalize_host/1`. */
export const normalizeHost = (domain: string): string | undefined => {
  const withoutRoot = Str.endsWith(".")(domain) ? Str.slice(domain, 0, -1) : domain;
  const labels = Str.split(".")(withoutRoot);
  if (Arr.some(labels, (label) => label === "")) {
    return undefined;
  }
  const encoded = Arr.map(labels, encodeLabel);
  return Arr.every(encoded, (label) => label !== undefined)
    ? Str.toLowerCase(Arr.join(encoded, "."))
    : undefined;
};

/** The only TXT name that proves the host, or `undefined`. Port of `record_name/1`. */
export const recordName = (domain: string): string | undefined => {
  const host = normalizeHost(domain);
  if (host === undefined) {
    return undefined;
  }
  const name = `_isagentready.${host}`;
  return isValidName(name) ? name : undefined;
};

const normalizeOwner = (name: string): string => Str.toLowerCase(Str.replace(/\.$/, "")(name));

// ── Answers ────────────────────────────────────────────────────────────

/**
 * The TXT values that prove `query`: the joined chunks of each TXT record
 * of class IN with the exact owner name. Port of `normalize_records/2`.
 */
export const txtValues = (
  query: string,
  answer: DnsAnswer,
):
  | { readonly ok: true; readonly values: ReadonlyArray<string> }
  | { readonly ok: false; readonly reason: DnsLookupError } => {
  if (answer.rcode !== "noerror") {
    return { ok: false, reason: answer.rcode === "nxdomain" ? "nxdomain" : "resolver_failure" };
  }
  if (answer.records.length > MAX_ANSWERS) {
    return { ok: false, reason: "too_many_answers" };
  }
  const values: Array<string> = [];
  for (const record of answer.records) {
    const value = recordValue(query, record);
    if (typeof value === "object") {
      return value;
    }
    if (value !== undefined) {
      values.push(value);
    }
  }
  return { ok: true, values };
};

/**
 * The value of one record: a string for an exact TXT record, `undefined`
 * for a record to ignore, or the error that ends the answer.
 */
const recordValue = (
  query: string,
  record: DnsRecord,
): string | undefined | { readonly ok: false; readonly reason: DnsLookupError } => {
  const owner = normalizeOwner(record.name);
  if (!isValidName(owner)) {
    return { ok: false, reason: "malformed_response" };
  }
  if (record.type !== TXT || record.class !== IN || owner !== query) {
    return undefined;
  }
  if (record.data.length > MAX_CHUNKS) {
    return { ok: false, reason: "too_many_chunks" };
  }
  const joined = joinChunks(record.data);
  return joined instanceof Uint8Array
    ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(joined)
    : { ok: false, reason: joined };
};

/** Port of `join_chunks/1`: each chunk in order, its size, then the running total. */
const joinChunks = (
  chunks: ReadonlyArray<Uint8Array>,
): Uint8Array | "malformed_response" | "answer_too_large" => {
  let total = 0;
  for (const chunk of chunks) {
    if (chunk.length > MAX_CHUNK_BYTES) {
      return "malformed_response";
    }
    total += chunk.length;
    if (total > MAX_ANSWER_BYTES) {
      return "answer_too_large";
    }
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
};

/**
 * The proof result of a lookup error. Port of
 * `normalize_dns_ownership_result/1`. A disagreement of the resolvers has its
 * own reason, so the owner can tell it apart from a missing record. Like an
 * outage, it counts as no pass and no loss.
 */
export const lookupProofFailure = (reason: DnsLookupError): ProofFailureReason => {
  if (reason === "invalid_record_name") {
    return "unsafe_target";
  }
  return reason === "resolver_disagreement" ? "resolvers_disagree" : "temporarily_unavailable";
};

/**
 * Checks the DNS proof of a host: the challenge is current, the record name
 * is valid, the exact TXT name holds the challenge, and a random sibling
 * name does not (no wildcard). Port of `verify/3`.
 */
export const verifyDnsProof = (input: {
  readonly domain: string;
  readonly challengeExpiresAt: number | null;
  readonly expected: string;
  readonly now: number;
}): Effect.Effect<
  { readonly ok: true } | { readonly ok: false; readonly reason: ProofFailureReason | "expired" },
  never,
  DnsResolver | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    if (input.challengeExpiresAt === null || input.challengeExpiresAt <= input.now) {
      return { ok: false, reason: "expired" } as const;
    }
    const name = recordName(input.domain);
    if (name === undefined) {
      return { ok: false, reason: "unsafe_target" } as const;
    }
    const resolver = yield* DnsResolver;
    const lookup = (query: string) =>
      Effect.match(resolver.lookupTxt(query), {
        onFailure: (error) => ({ ok: false, reason: error.reason }) as const,
        onSuccess: (answer) => txtValues(query, answer),
      });
    const found = yield* lookup(name);
    if (!found.ok) {
      return { ok: false, reason: lookupProofFailure(found.reason) } as const;
    }
    if (Arr.isReadonlyArrayEmpty(found.values)) {
      return { ok: false, reason: "record_not_found" } as const;
    }
    if (!Arr.contains(found.values, input.expected)) {
      return { ok: false, reason: "invalid_proof" } as const;
    }
    const random = yield* SecureRandom.SecureRandom;
    const probe = `_isagentready-${Encoding.encode(yield* random.randomBytes(8))}.${Str.slice(name, "_isagentready.".length)}`;
    const sibling = yield* lookup(probe);
    return sibling.ok && Arr.contains(sibling.values, input.expected)
      ? ({ ok: false, reason: "wildcard_record" } as const)
      : ({ ok: true } as const);
  });

// ── DNS over HTTPS ─────────────────────────────────────────────────────

const DnsJson = Schema.Struct({
  Status: Schema.Int,
  Answer: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Schema.String.check(Schema.isMaxLength(MAX_NAME_BYTES + 1)),
        type: Schema.Int,
        data: Schema.String.check(Schema.isMaxLength(8192)),
      }),
    ),
  ),
});

const decodeDnsJson = Schema.decodeUnknownOption(DnsJson);

/** One escape of quoted TXT text at `index` (the backslash): its bytes and its length. */
const escapeAt = (
  text: string,
  index: number,
): { readonly bytes: ReadonlyArray<number>; readonly length: number } | undefined => {
  const digits = Str.slice(text, index + 1, index + 4);
  if (/^\d{3}$/.test(digits) && Number(digits) <= 255) {
    return { bytes: [Number(digits)], length: 4 };
  }
  const escaped = text[index + 1];
  return escaped === undefined ? undefined : { bytes: [...utf8(escaped)], length: 2 };
};

/** One quoted string that starts at `index` (after the quote): its bytes and the index after it. */
const quotedAt = (
  text: string,
  start: number,
): { readonly bytes: Uint8Array; readonly next: number } | undefined => {
  const bytes: Array<number> = [];
  let index = start;
  while (index < text.length) {
    const character = text[index] ?? "";
    if (character === '"') {
      return { bytes: Uint8Array.from(bytes), next: index + 1 };
    }
    const escape = character === "\\" ? escapeAt(text, index) : undefined;
    if (character === "\\" && escape === undefined) {
      return undefined;
    }
    const codePoint = Option.getOrElse(Str.codePointAt(index)(text), () => 0);
    const step = escape ?? {
      bytes: [...utf8(String.fromCodePoint(codePoint))],
      length: codePoint > 0xff_ff ? 2 : 1,
    };
    bytes.push(...step.bytes);
    index += step.length;
  }
  return undefined;
};

/**
 * The chunks of the presentation form of TXT data: quoted strings with `\"`,
 * `\\` and `\DDD` escapes. `undefined` for any other form.
 */
export const parseTxtData = (text: string): ReadonlyArray<Uint8Array> | undefined => {
  const chunks: Array<Uint8Array> = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] === " ") {
      index += 1;
      continue;
    }
    const quoted = text[index] === '"' ? quotedAt(text, index + 1) : undefined;
    if (quoted === undefined) {
      return undefined;
    }
    chunks.push(quoted.bytes);
    index = quoted.next;
  }
  return chunks;
};

const RCODES: Readonly<Record<number, DnsAnswer["rcode"]>> = {
  0: "noerror",
  2: "servfail",
  3: "nxdomain",
  5: "refused",
};

/**
 * Decodes a DNS over HTTPS JSON response (`application/dns-json`, as the
 * Cloudflare and Google resolvers send it) into an answer. A body that is
 * not this form gives `undefined`; the Worker layer reports it as
 * `resolver_failure`.
 */
export const parseDnsJson = (body: string): Effect.Effect<DnsAnswer | undefined> =>
  Effect.map(parseJson(body), (json) => {
    const decoded = decodeDnsJson(json);
    if (decoded._tag === "None") {
      return undefined;
    }
    const records: Array<DnsRecord> = [];
    for (const record of decoded.value.Answer ?? []) {
      const data = record.type === TXT ? parseTxtData(record.data) : [];
      if (data === undefined) {
        return undefined;
      }
      records.push({ name: record.name, type: record.type, class: IN, data });
    }
    return { rcode: RCODES[decoded.value.Status] ?? "other", records };
  });
