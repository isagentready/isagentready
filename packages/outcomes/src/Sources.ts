/**
 * The official crawler sources: port of `CrawlerRegistry.parse_source/3`,
 * `validate_source_set/1`, `CrawlerSourceFetcher` and the
 * `RefreshCrawlerSourcesJob`.
 *
 * A refresh fetches every registry source, parses each into public CIDRs,
 * refuses a set in which two identities overlap, and stores the complete set
 * in one batch. Any failure stores nothing, so the last good set stays active
 * and the imports keep using it.
 */
import { Outcomes } from "@isagentready/db/Outcomes";
import type { QueryError } from "@isagentready/db/Errors";
import { globallyRoutable } from "@isagentready/outbound-transport/address-policy";
import {
  type IpAddress,
  fromParts,
  parseAddress,
} from "@isagentready/outbound-transport/ip-address";
import { OutboundTransport } from "@isagentready/outbound-transport";
import { isValidUtf8 } from "@isagentready/outbound-transport/bytes";
import { parseIsoDateTime, parseIsoNaiveDateTime } from "@isagentready/scanner/iso8601";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "@isagentready/scanner/json";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { type CrawlerIdentity, crawlerIdentities, registryVersion } from "./Registry.ts";

/** A source that the refresh cannot use. The reasons are the Elixir atoms, plus `invalid_json`. */
export class SourceRefused extends Schema.TaggedError<SourceRefused>()(
  "@isagentready/outcomes/SourceRefused",
  {
    reason: Schema.Literals([
      "unknown_source",
      "invalid_json",
      "missing_creation_time",
      "invalid_creation_time",
      "invalid_source_schema",
      "invalid_cidr",
      "empty_cidrs",
      "overlapping_crawler_sources",
      "source_not_allowlisted",
      "unexpected_status",
      "invalid_content_type",
      "request_failed",
    ]),
  },
) {}

type Reason = SourceRefused["reason"];

/** One parsed source, the input of `insertCrawlerSourceSet`. */
export interface ParsedSource {
  readonly registryVersion: string;
  readonly provider: string;
  readonly crawlerIdentity: string;
  readonly sourceUrl: string;
  readonly providerCreationTime: number;
  readonly fetchedAt: number;
  readonly contentSha256: Uint8Array;
  readonly cidrs: ReadonlyArray<string>;
}

const width = (address: IpAddress): bigint => (address.family === "inet" ? 32n : 128n);
const unit = (address: IpAddress): bigint => (address.family === "inet" ? 8n : 16n);

const integerOf = (address: IpAddress): bigint =>
  Arr.reduce(address.parts, 0n, (acc, part) => (acc << unit(address)) + BigInt(part));

/** `cidr_end_is_global?/2`: the last address of the range is globally routable. */
const lastIsGlobal = (address: IpAddress, bits: bigint): boolean => {
  const hostMask = (1n << (width(address) - bits)) - 1n;
  const last = integerOf(address) | hostMask;
  const step = unit(address);
  const count = Number(width(address) / step);
  const parts = Arr.makeBy(count, (index) =>
    Number((last >> (BigInt(count - 1 - index) * step)) & ((1n << step) - 1n)),
  );
  const end = fromParts(parts);
  return end !== undefined && globallyRoutable(end);
};

/** A CIDR text as `parse_cidr/1` reads it: the address and the prefix length. */
const parseCidr = (cidr: string): { readonly address: IpAddress; readonly bits: bigint } | null => {
  const slash = Str.indexOf(cidr, "/");
  if (Option.isNone(slash)) {
    return null;
  }
  const address = parseAddress(Str.slice(cidr, 0, slash.value));
  const prefix = Str.slice(cidr, slash.value + 1);
  return address === undefined || !/^[+-]?[0-9]+$/u.test(prefix)
    ? null
    : { address, bits: BigInt(prefix) };
};

/** `public_cidr?/1`. */
const isPublicCidr = (value: JsonValue | undefined): value is string => {
  if (typeof value !== "string") {
    return false;
  }
  const parsed = parseCidr(value);
  return (
    parsed !== null &&
    parsed.bits >= 0n &&
    parsed.bits <= width(parsed.address) &&
    globallyRoutable(parsed.address) &&
    lastIsGlobal(parsed.address, parsed.bits)
  );
};

/** `creation_time/2`: `creationTime` first, then `creation_time`; a naive time is UTC. */
const creationTime = (json: Readonly<Record<string, JsonValue>>): number | Reason => {
  const value = Rec.has(json, "creationTime") ? json["creationTime"] : json["creation_time"];
  if (!Rec.has(json, "creationTime") && !Rec.has(json, "creation_time")) {
    return "missing_creation_time";
  }
  if (typeof value !== "string") {
    return "invalid_creation_time";
  }
  const parsed = parseIsoDateTime(value);
  const instant = parsed.ok ? parsed : parseIsoNaiveDateTime(value);
  return instant.ok ? Number(instant.instant.micros / 1000n) : "invalid_creation_time";
};

/** `parse_prefixes/1`: every prefix must be a public CIDR; the result is unique and sorted. */
const parsePrefixes = (prefixes: ReadonlyArray<JsonValue>): ReadonlyArray<string> | Reason => {
  const cidrs: Array<string> = [];
  for (const prefix of prefixes) {
    const value = isJsonObject(prefix)
      ? Arr.findFirst(
          ["ipv4Prefix", "ipv6Prefix", "ipv4_prefix", "ipv6_prefix"],
          (key) => prefix[key] !== undefined && prefix[key] !== null && prefix[key] !== false,
        ).pipe(
          Option.map((key) => prefix[key]),
          Option.getOrUndefined,
        )
      : undefined;
    if (!isPublicCidr(value)) {
      return "invalid_cidr";
    }
    cidrs.push(value);
  }
  return Arr.sort(Arr.dedupe(cidrs), Order.String);
};

const sha256 = (bytes: Uint8Array): Effect.Effect<Uint8Array> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new Uint8Array(bytes))),
    (digest) => new Uint8Array(digest),
  );

/** The decoded JSON of a body, as Jason reads it: a byte order mark or invalid UTF-8 is invalid. */
const decodeBody = (body: Uint8Array): JsonValue | null => {
  const hasBom = body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf;
  if (hasBom || !isValidUtf8(body)) {
    return null;
  }
  const json = decodeJson(new TextDecoder().decode(body));
  return Result.isSuccess(json) ? json.success : null;
};

/** The creation time and the public CIDRs of a payload, checked in the Elixir order. */
const payloadOf = (
  body: Uint8Array,
): { readonly created: number; readonly cidrs: ReadonlyArray<string> } | Reason => {
  const json = decodeBody(body);
  if (json === null) {
    return "invalid_json";
  }
  if (!isJsonObject(json)) {
    return "missing_creation_time";
  }
  const created = creationTime(json);
  if (typeof created === "string") {
    return created;
  }
  const prefixes = json["prefixes"];
  if (!isJsonArray(prefixes)) {
    return "invalid_source_schema";
  }
  const cidrs = parsePrefixes(prefixes);
  if (typeof cidrs === "string") {
    return cidrs;
  }
  return cidrs.length === 0 ? "empty_cidrs" : { created, cidrs };
};

/** `parse_source/3`: one provider payload into validated public CIDRs. */
export const parseSource = (
  entry: CrawlerIdentity,
  body: Uint8Array,
  fetchedAt: number,
): Effect.Effect<ParsedSource, SourceRefused> =>
  Effect.gen(function* () {
    if (!Arr.contains(crawlerIdentities, entry)) {
      return yield* new SourceRefused({ reason: "unknown_source" });
    }
    const payload = payloadOf(body);
    if (typeof payload === "string") {
      return yield* new SourceRefused({ reason: payload });
    }
    const { created, cidrs } = payload;
    return {
      registryVersion,
      provider: entry.provider,
      crawlerIdentity: entry.identity,
      sourceUrl: entry.url,
      providerCreationTime: created,
      fetchedAt,
      contentSha256: yield* sha256(body),
      cidrs,
    };
  });

/** The providers whose identities share reviewed infrastructure (`@reviewed_shared_provider_ranges`). */
const sharedProviders: ReadonlySet<string> = new Set(["openai"]);

const masked = (address: IpAddress, bits: bigint): bigint =>
  integerOf(address) >> (width(address) - bits);

/** `cidrs_overlap?/2`: one family, and equal on the shorter prefix. */
const cidrsOverlap = (left: string, right: string): boolean => {
  const a = parseCidr(left);
  const b = parseCidr(right);
  if (a === null || b === null || a.address.family !== b.address.family) {
    return false;
  }
  const common = a.bits < b.bits ? a.bits : b.bits;
  return masked(a.address, common) === masked(b.address, common);
};

/** `source_overlap?/2`. */
const sourcesOverlap = (left: ParsedSource, right: ParsedSource): boolean =>
  left.crawlerIdentity !== right.crawlerIdentity &&
  !(left.provider === right.provider && sharedProviders.has(left.provider)) &&
  Arr.some(left.cidrs, (a) => Arr.some(right.cidrs, (b) => cidrsOverlap(a, b)));

/** `validate_source_set/1`: no two identities of the set may overlap. */
export const sourceSetOverlaps = (sources: ReadonlyArray<ParsedSource>): boolean =>
  Arr.some(sources, (left, index) =>
    Arr.some(Arr.drop(sources, index + 1), (right) => sourcesOverlap(left, right)),
  );

/** One fetched source body and its ETag. */
export interface FetchedSource {
  readonly body: Uint8Array;
  readonly etag: string | null;
}

/** The allowlisted URLs of the official crawler IP registries. */
export const crawlerSourceUrls: ReadonlyArray<string> = Arr.map(
  crawlerIdentities,
  (entry) => entry.url,
);

/** The transport limits for one official crawler source fetch. */
export const CRAWLER_SOURCE_REQUEST_OPTIONS = {
  maxBodySize: 2 * 1024 * 1024,
  receiveTimeoutMillis: 5_000,
  connectTimeoutMillis: 5_000,
  maxRedirects: 0,
  maxRetries: 0,
} as const;

/** The fetch of one allowlisted registry URL. */
export class CrawlerSourceFetcher extends Context.Service<
  CrawlerSourceFetcher,
  { readonly fetch: (url: string) => Effect.Effect<FetchedSource, SourceRefused> }
>()("@isagentready/outcomes/CrawlerSourceFetcher") {
  /**
   * `CrawlerSourceFetcher.fetch/2` on the outbound transport: only the
   * registry URLs, 2 MB at most, 5 s timeouts, no redirect, no retry, status
   * 200 and a JSON media type (`chatgpt-user.json` may also be
   * `application/octet-stream`).
   */
  static readonly layer: Layer.Layer<CrawlerSourceFetcher, never, OutboundTransport> = Layer.effect(
    CrawlerSourceFetcher,
    Effect.gen(function* () {
      const transport = yield* OutboundTransport;
      const allowed = new Set(crawlerSourceUrls);
      return CrawlerSourceFetcher.of({
        fetch: (url) =>
          Effect.gen(function* () {
            if (!allowed.has(url)) {
              return yield* new SourceRefused({ reason: "source_not_allowlisted" });
            }
            const response = yield* Effect.mapError(
              transport.request(url, "GET", CRAWLER_SOURCE_REQUEST_OPTIONS),
              () => new SourceRefused({ reason: "request_failed" }),
            );
            if (response.status !== 200) {
              return yield* new SourceRefused({ reason: "unexpected_status" });
            }
            const mediaType = Str.toLowerCase(
              Str.trim(Str.split(response.headers["content-type"] ?? "", ";")[0] ?? ""),
            );
            const accepted =
              mediaType === "application/json" ||
              (url === "https://openai.com/chatgpt-user.json" &&
                mediaType === "application/octet-stream");
            if (!accepted) {
              return yield* new SourceRefused({ reason: "invalid_content_type" });
            }
            return { body: response.body, etag: response.headers["etag"] ?? null };
          }),
      });
    }),
  );
}

/**
 * `RefreshCrawlerSourcesJob.perform/1`: fetches and parses every registry
 * source in order, stops at the first failure, refuses an overlapping set,
 * then stores the complete set in one batch. It returns the activation set id.
 * A Cron Trigger runs it; a failure leaves the last good set active.
 */
export const refreshCrawlerSources: Effect.Effect<
  string,
  SourceRefused | QueryError,
  CrawlerSourceFetcher | Outcomes
> = Effect.gen(function* () {
  const fetcher = yield* CrawlerSourceFetcher;
  const fetchedAt = yield* Clock.currentTimeMillis;
  const sources = yield* Effect.forEach(crawlerIdentities, (entry) =>
    Effect.flatMap(fetcher.fetch(entry.url), (response) =>
      Effect.map(parseSource(entry, response.body, fetchedAt), (source) => ({
        source,
        etag: response.etag,
      })),
    ),
  );
  if (sourceSetOverlaps(Arr.map(sources, (item) => item.source))) {
    return yield* new SourceRefused({ reason: "overlapping_crawler_sources" });
  }
  return yield* (yield* Outcomes).insertCrawlerSourceSet(
    Arr.map(sources, ({ source, etag }) => ({
      registryVersion: source.registryVersion,
      provider: source.provider,
      crawlerIdentity: source.crawlerIdentity,
      sourceUrl: source.sourceUrl,
      providerCreationTime: source.providerCreationTime,
      fetchedAt: source.fetchedAt,
      etag,
      contentSha256: source.contentSha256,
      cidrs: source.cidrs,
    })),
  );
});
