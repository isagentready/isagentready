/**
 * Port of `Isagentready.Outcomes.CrawlerLogImporter.parse_path/2`: the
 * bounded aggregation of a canonical crawler log CSV of an owner.
 *
 * Each row becomes at most two daily counters: a crawler counter (verified,
 * claimed or unclassified) and an AI referral counter. The raw request
 * fields (address, user agent, path, referer) stay out of the result.
 *
 * A crawler is verified only when its user agent matches a registry identity
 * and its address is in a CIDR of an official source snapshot that was
 * published before the request and fetched after it.
 */
import { globallyRoutable } from "@isagentready/outbound-transport/address-policy";
import { type IpAddress, parseAddress } from "@isagentready/outbound-transport/ip-address";
import {
  formatIsoDate,
  type IsoDate,
  type IsoInstant,
  parseIsoDateTime,
} from "@isagentready/scanner/iso8601";
import { parseUri } from "@isagentready/scanner/uri";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import type { RowVerdict } from "./Csv.ts";
import { readCsvStream, sizeRefusal } from "./CsvInput.ts";
import { ImportRefused } from "./Errors.ts";
import {
  classifierVersion,
  classifyReferral,
  type CrawlerIdentity,
  matchUserAgent,
  registryVersion,
} from "./Registry.ts";
import type { Upload } from "./SearchConsole.ts";

/** `CsvLimits.crawler_log_max_bytes/0`. */
export const crawlerLogMaxBytes = 25 * 1024 * 1024;

const header = [
  "occurred_at",
  "client_ip",
  "method",
  "host",
  "path",
  "status",
  "user_agent",
  "referer",
] as const;
const maxRows = 250_000;
const maxUserAgentBytes = 1024;
const maxRefererBytes = 2048;
const maxDays = 90;

/** One active official crawler source, as `Outcomes.active_crawler_snapshots/0` gives it. */
export interface CrawlerSnapshot {
  readonly id: string;
  readonly provider: string;
  readonly identity: string;
  /** Milliseconds since the epoch. */
  readonly providerCreationTime: number;
  /** Milliseconds since the epoch. */
  readonly fetchedAt: number;
  readonly cidrs: ReadonlyArray<string>;
}

/** One daily counter of the import. */
interface CrawlerMetric {
  readonly date: string;
  readonly metricKey:
    | "verified_crawler_requests"
    | "claimed_crawler_requests"
    | "unclassified_requests"
    | "ai_referrals";
  readonly provider: string | null;
  readonly crawlerIdentity: string | null;
  readonly product: string | null;
  readonly evidenceKind: string;
  readonly statusClass: number | null;
  readonly classifierVersion: string | null;
  readonly crawlerSourceSnapshotId: string | null;
  readonly value: number;
}

export interface CrawlerLogImport {
  readonly metrics: ReadonlyArray<CrawlerMetric>;
  readonly acceptedRows: number;
  readonly unverifiedRows: number;
  readonly dateFrom: string;
  readonly dateTo: string;
  readonly sourceTimezone: "UTC";
  readonly scope: {
    readonly host: string;
    readonly registry_version: string;
    readonly classifier_version: string;
  };
}

type Reason = ImportRefused["reason"];

const encoder = new TextEncoder();
const byteSize = (text: string): number => encoder.encode(text).length;

/** The address as one integer, with the bit width of its family. */
const addressValue = (address: IpAddress): { readonly value: bigint; readonly width: bigint } =>
  address.family === "inet"
    ? {
        value: Arr.reduce(address.parts, 0n, (acc, part) => (acc << 8n) + BigInt(part)),
        width: 32n,
      }
    : {
        value: Arr.reduce(address.parts, 0n, (acc, part) => (acc << 16n) + BigInt(part)),
        width: 128n,
      };

/**
 * `mask_address/2`: `integer >>> (width - bits)`. As in Elixir, two families
 * compare their shifted integers, and a negative shift is a left shift.
 */
const masked = (address: IpAddress, bits: bigint): bigint => {
  const { value, width } = addressValue(address);
  return value >> (width - bits);
};

/** A CIDR of a snapshot, parsed once: `null` when `cidr_contains?/2` is always false. */
const parseCidr = (cidr: string): { readonly network: IpAddress; readonly bits: bigint } | null => {
  const slashAt = Str.indexOf(cidr, "/");
  if (Option.isNone(slashAt)) {
    return null;
  }
  const slash = slashAt.value;
  const network = parseAddress(Str.slice(cidr, 0, slash));
  const prefix = Str.slice(cidr, slash + 1);
  return network === undefined || !/^[+-]?[0-9]+$/u.test(prefix)
    ? null
    : { network, bits: BigInt(prefix) };
};

interface PreparedSnapshot {
  readonly snapshot: CrawlerSnapshot;
  readonly from: bigint;
  readonly to: bigint;
  readonly cidrs: ReadonlyArray<{ readonly network: IpAddress; readonly bits: bigint }>;
}

const prepare = (snapshot: CrawlerSnapshot): PreparedSnapshot => ({
  snapshot,
  from: BigInt(snapshot.providerCreationTime) * 1000n,
  to: BigInt(snapshot.fetchedAt) * 1000n,
  cidrs: Arr.flatMap(snapshot.cidrs, (cidr) => {
    const parsed = parseCidr(cidr);
    return parsed === null ? [] : [parsed];
  }),
});

/** `applicable_snapshot/4`: the earliest fetched, then the latest published, of the matching snapshots. */
const applicableSnapshot = (
  identity: CrawlerIdentity,
  address: IpAddress,
  instant: IsoInstant,
  snapshots: ReadonlyArray<PreparedSnapshot>,
): CrawlerSnapshot | null => {
  const matching = Arr.filter(
    snapshots,
    (prepared) =>
      prepared.snapshot.provider === identity.provider &&
      prepared.snapshot.identity === identity.identity &&
      prepared.from <= instant.micros &&
      instant.micros <= prepared.to &&
      Arr.some(
        prepared.cidrs,
        (cidr) => masked(cidr.network, cidr.bits) === masked(address, cidr.bits),
      ),
  );
  const order = Order.combine(
    Order.mapInput(Order.Number, (prepared: PreparedSnapshot) => prepared.snapshot.fetchedAt),
    Order.mapInput(
      Order.flip(Order.Number),
      (prepared: PreparedSnapshot) => prepared.snapshot.providerCreationTime,
    ),
  );
  const first = Arr.sort(matching, order)[0];
  return first === undefined ? null : first.snapshot;
};

/** `URI.decode_www_form/1`: `+` is a space, a valid `%XX` is a byte, any other `%` stays. */
const decodeWwwForm = (text: string): string => {
  const input = encoder.encode(text);
  const output: Array<number> = [];
  const hex = (byte: number | undefined): number | null => {
    if (byte === undefined) return null;
    if (byte >= 48 && byte <= 57) return byte - 48;
    if (byte >= 65 && byte <= 70) return byte - 55;
    return byte >= 97 && byte <= 102 ? byte - 87 : null;
  };
  let index = 0;
  while (index < input.length) {
    const byte = input[index] ?? 0;
    const high = byte === 37 ? hex(input[index + 1]) : null;
    const low = byte === 37 ? hex(input[index + 2]) : null;
    if (byte === 43) {
      output.push(32);
      index += 1;
    } else if (high !== null && low !== null) {
      output.push(high * 16 + low);
      index += 3;
    } else {
      output.push(byte);
      index += 1;
    }
  }
  return new TextDecoder().decode(Uint8Array.from(output));
};

/** `URI.decode_query/1` of a path, read for `utm_source` only. A later pair wins. */
const utmSourceOf = (path: string): string | null => {
  const query = parseUri(path).query;
  if (query === undefined || query === "") {
    return null;
  }
  let source: string | null = null;
  for (const pair of Str.split(query, "&")) {
    const equals = Str.indexOf(pair, "=");
    const key = decodeWwwForm(Option.isNone(equals) ? pair : Str.slice(pair, 0, equals.value));
    if (key === "utm_source") {
      source = Option.isNone(equals) ? "" : decodeWwwForm(Str.slice(pair, equals.value + 1));
    }
  }
  return source;
};

interface ParsedRow {
  readonly date: IsoDate;
  readonly metrics: ReadonlyArray<CrawlerMetric>;
  readonly verified: boolean;
}

/** The field checks of `parse_row/2`, in the Elixir order. */
/** The text checks of `parse_row/2`, in the Elixir order, before the timestamp. */
const textRules: ReadonlyArray<
  readonly [(row: ReadonlyArray<string>, ownedHost: string) => boolean, Reason]
> = [
  [(row) => row[2] === "GET" || row[2] === "HEAD", "unsupported_method"],
  [(row, ownedHost) => row[3] === ownedHost, "host_mismatch"],
  [(row) => Str.startsWith(row[4] ?? "", "/"), "invalid_path"],
  [(row) => byteSize(row[6] ?? "") <= maxUserAgentBytes, "user_agent_too_long"],
  [(row) => byteSize(row[7] ?? "") <= maxRefererBytes, "referer_too_long"],
];

/** `Integer.parse/1` of a whole status in 100..599, or `null`. */
const statusOf = (text: string): number | null => {
  const code = /^[+-]?[0-9]+$/u.test(text) ? Number(text) : Number.NaN;
  return code >= 100 && code <= 599 ? code : null;
};

/** The field checks of `parse_row/2`, in the Elixir order. */
const checkFields = (
  row: ReadonlyArray<string>,
  ownedHost: string,
):
  | Reason
  | { readonly instant: IsoInstant; readonly address: IpAddress; readonly status: number } => {
  const broken = Arr.findFirst(textRules, ([passes]) => !passes(row, ownedHost));
  if (Option.isSome(broken)) {
    return broken.value[1];
  }
  const parsed = parseIsoDateTime(row[0] ?? "");
  if (!parsed.ok) return parsed.error;
  const address = parseAddress(row[1] ?? "");
  if (address === undefined) return "einval";
  if (!globallyRoutable(address)) return "non_global_ip";
  const status = statusOf(row[5] ?? "");
  return status === null ? "invalid_row" : { instant: parsed.instant, address, status };
};

/** The crawler counter of a request: verified, claimed or unclassified. */
const crawlerMetric = (
  date: string,
  identity: CrawlerIdentity | null,
  snapshot: CrawlerSnapshot | null,
  status: number,
): CrawlerMetric => {
  const kind = snapshot !== null ? "verified" : identity === null ? "unclassified" : "claimed";
  return {
    date,
    metricKey: crawlerKeys[kind][0],
    ...(identity === null
      ? { provider: null, crawlerIdentity: null, product: null }
      : {
          provider: identity.provider,
          crawlerIdentity: identity.identity,
          product: identity.purpose,
        }),
    evidenceKind: crawlerKeys[kind][1],
    statusClass: Math.floor(status / 100),
    classifierVersion: null,
    crawlerSourceSnapshotId: snapshot?.id ?? null,
    value: 1,
  };
};

const crawlerKeys = {
  verified: ["verified_crawler_requests", "verified_official_range"],
  claimed: ["claimed_crawler_requests", "claimed_historical"],
  unclassified: ["unclassified_requests", "unclassified"],
} as const;

/** The AI referral counter of a request, or nothing. */
const referralMetrics = (
  date: string,
  row: ReadonlyArray<string>,
): ReadonlyArray<CrawlerMetric> => {
  const referral = classifyReferral(row[7] ?? "", utmSourceOf(row[4] ?? ""));
  return referral === null
    ? []
    : [
        {
          date,
          metricKey: "ai_referrals",
          provider: referral.provider,
          crawlerIdentity: null,
          product: referral.product,
          evidenceKind: referral.evidenceKind,
          statusClass: null,
          classifierVersion: referral.classifierVersion,
          crawlerSourceSnapshotId: null,
          value: 1,
        },
      ];
};

/** `parse_row/2`. */
const parseRow = (
  row: ReadonlyArray<string>,
  ownedHost: string,
  snapshots: ReadonlyArray<PreparedSnapshot>,
): ParsedRow | Reason => {
  if (row.length !== 8) {
    return "invalid_column_count";
  }
  const checked = checkFields(row, ownedHost);
  if (typeof checked === "string") {
    return checked;
  }
  const date = formatIsoDate(checked.instant.date);
  const identity = matchUserAgent(row[6] ?? "");
  const snapshot =
    identity === null
      ? null
      : applicableSnapshot(identity, checked.address, checked.instant, snapshots);
  return {
    date: checked.instant.date,
    metrics: [
      crawlerMetric(date, identity, snapshot, checked.status),
      ...referralMetrics(date, row),
    ],
    verified: snapshot !== null,
  };
};

const keyOf = (metric: CrawlerMetric): string =>
  Arr.join(
    Arr.map(
      [
        metric.date,
        metric.metricKey,
        metric.provider,
        metric.crawlerIdentity,
        metric.product,
        metric.evidenceKind,
        metric.statusClass,
        metric.classifierVersion,
        metric.crawlerSourceSnapshotId,
      ],
      (part) => (part === null ? "\u0001" : `${part}`),
    ),
    "\u0000",
  );

/** `metric_sort/1`: by date, key and provider. */
const metricOrder = Order.combine(
  Order.mapInput(Order.String, (metric: CrawlerMetric) => metric.date),
  Order.combine(
    Order.mapInput(Order.String, (metric: CrawlerMetric) => metric.metricKey),
    Order.mapInput(Order.String, (metric: CrawlerMetric) => metric.provider ?? ""),
  ),
);

type Span = { first: IsoDate | null; last: IsoDate | null };

const spanTooWide = (span: Span): boolean =>
  span.first !== null && span.last !== null && span.last.days - span.first.days >= maxDays;

const extendSpan = (span: Span, date: IsoDate): void => {
  span.first = span.first === null || date.days < span.first.days ? date : span.first;
  span.last = span.last === null || date.days > span.last.days ? date : span.last;
};

interface AggregateState {
  readonly metrics: Map<string, CrawlerMetric>;
  accepted: number;
  unverified: number;
  readonly span: Span;
  failure: Reason | null;
  seenHeader: boolean;
}

/** The rows of `aggregate/2` behind an exact header, and the state they build. */
const makeAggregate = (ownedHost: string, snapshots: ReadonlyArray<PreparedSnapshot>) => {
  const state: AggregateState = {
    metrics: new Map(),
    accepted: 0,
    unverified: 0,
    span: { first: null, last: null },
    failure: null,
    seenHeader: false,
  };
  const count = (metric: CrawlerMetric): void => {
    const key = keyOf(metric);
    const existing = state.metrics.get(key);
    state.metrics.set(
      key,
      existing === undefined ? metric : { ...existing, value: existing.value + 1 },
    );
  };
  const add = (parsed: ParsedRow): void => {
    // Once the span passes 90 days the import fails at the end, so the counters
    // stop growing; the rows are still checked, to keep the Elixir error order.
    if (!spanTooWide(state.span)) {
      Arr.forEach(parsed.metrics, count);
    }
    state.accepted += 1;
    state.unverified += parsed.verified ? 0 : 1;
    extendSpan(state.span, parsed.date);
  };
  const step = (row: ReadonlyArray<string>): Reason | null => {
    if (!state.seenHeader) {
      state.seenHeader = true;
      const exact =
        row.length === header.length && Arr.every(row, (cell, index) => cell === header[index]);
      return exact ? null : "invalid_header";
    }
    if (state.accepted === maxRows) {
      return "too_many_rows";
    }
    const parsed = parseRow(row, ownedHost, snapshots);
    if (typeof parsed === "string") {
      return parsed;
    }
    add(parsed);
    return null;
  };
  const onRow = (row: ReadonlyArray<string>): RowVerdict => {
    state.failure = step(row);
    return state.failure === null ? "continue" : "stop";
  };
  return { state, onRow };
};

/** `parse_path/2`: one crawler log of the owned host. */
export const parseCrawlerLog = <E, R>(input: {
  readonly ownedHost: string;
  readonly snapshots: ReadonlyArray<CrawlerSnapshot>;
  readonly log: Upload<E, R>;
}): Effect.Effect<CrawlerLogImport, ImportRefused | E, R> =>
  Effect.gen(function* () {
    const refusal = sizeRefusal(input.log.size, crawlerLogMaxBytes);
    if (refusal !== null) {
      return yield* new ImportRefused({ reason: refusal });
    }
    const aggregate = makeAggregate(input.ownedHost, Arr.map(input.snapshots, prepare));
    const result = yield* readCsvStream(
      input.log.chunks,
      {
        declaredBytes: input.log.size,
        maxBytes: crawlerLogMaxBytes,
        maxLineBytes: 32 * 1024,
        trimBom: false,
      },
      aggregate.onRow,
    );
    const { metrics, accepted, unverified, span, failure } = aggregate.state;
    const reason: Reason | null = result.kind === "failed" ? result.reason : failure;
    if (reason !== null) {
      return yield* new ImportRefused({ reason });
    }
    const from = span.first;
    const to = span.last;
    if (from === null || to === null) {
      return yield* new ImportRefused({ reason: "empty_file" });
    }
    if (to.days - from.days >= maxDays) {
      return yield* new ImportRefused({ reason: "date_span_too_large" });
    }
    return {
      metrics: Arr.sort([...metrics.values()], metricOrder),
      acceptedRows: accepted,
      unverifiedRows: unverified,
      dateFrom: formatIsoDate(from),
      dateTo: formatIsoDate(to),
      sourceTimezone: "UTC",
      scope: {
        host: input.ownedHost,
        registry_version: registryVersion,
        classifier_version: classifierVersion,
      },
    };
  });
