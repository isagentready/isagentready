/**
 * The `DnsResolver` of the Worker: DNS over HTTPS to two independent
 * providers (`application/dns-json`).
 *
 * - The Worker asks Cloudflare (`cloudflare-dns.com`) and Google
 *   (`dns.google`) at the same time.
 * - It gives an answer only when both answers agree: the same rcode and the
 *   same set of records. A record is its owner name (lower case, without the
 *   final dot), its type and its data bytes. The order does not matter.
 * - A query name outside the DNS limits gives `resolver_failure` before any
 *   request.
 * - A disagreement gives `resolver_disagreement`. A failed provider, a body
 *   over 64 KiB or a body that does not decode gives `resolver_failure`. No
 *   answer within `DNS_TIMEOUT_MS` gives `timeout`. The proof then counts no
 *   pass and no loss, so a stale or false answer of one provider cannot pass
 *   or fail a proof.
 *
 * A provider can keep a negative answer for its cache time. A new record can
 * therefore pass up to one negative-cache TTL late.
 */
import {
  type DnsAnswer,
  DnsLookupFailed,
  DnsResolver,
  DNS_TIMEOUT_MS,
  parseDnsJson,
} from "@isagentready/monitoring/DnsOwnership";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { collectCapped } from "../http/frame/capped.ts";

/** The largest response body of one provider. */
const MAX_DNS_BODY_BYTES = 65_536;

/** The TXT data form of a provider: quoted strings, or the plain joined text. */
type TxtForm = "quoted" | "plain";

interface Provider {
  readonly name: string;
  readonly endpoint: string;
  readonly txt: TxtForm;
}

/** The two providers. Google sends TXT data as plain joined text, without quotes. */
const DNS_PROVIDERS: readonly [Provider, Provider] = [
  { name: "cloudflare", endpoint: "https://cloudflare-dns.com/dns-query", txt: "quoted" },
  { name: "google", endpoint: "https://dns.google/resolve", txt: "plain" },
];

const TXT = 16;
const MAX_CHUNK_BYTES = 255;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

/** One byte in the presentation form: printable ASCII as text, other bytes as `\DDD`. */
const presentByte = (byte: number): string => {
  if (byte === 0x22 || byte === 0x5c) {
    return `\\${String.fromCharCode(byte)}`;
  }
  return byte >= 0x20 && byte < 0x7f
    ? String.fromCharCode(byte)
    : `\\${Str.padStart(3, "0")(String(byte))}`;
};

/** Plain TXT text as quoted strings of at most 255 bytes each. */
export const quotePlainTxt = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  const chunks = Arr.map(
    Arr.range(0, Math.max(Math.ceil(bytes.length / MAX_CHUNK_BYTES), 1) - 1),
    (index) => bytes.subarray(index * MAX_CHUNK_BYTES, (index + 1) * MAX_CHUNK_BYTES),
  );
  return Arr.join(
    Arr.map(chunks, (chunk) => `"${Arr.join(Arr.map(Arr.fromIterable(chunk), presentByte), "")}"`),
    " ",
  );
};

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeJson = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** The body in the quoted form of `parseDnsJson`. A body that is not JSON stays as it is. */
const quotedBody = (body: string, form: TxtForm): string => {
  if (form === "quoted") {
    return body;
  }
  const parsed = decodeJson(body);
  if (Option.isNone(parsed) || !isRecord(parsed.value) || !Arr.isArray(parsed.value["Answer"])) {
    return body;
  }
  const answers = Arr.map(parsed.value["Answer"], (answer: unknown) =>
    isRecord(answer) && answer["type"] === TXT && typeof answer["data"] === "string"
      ? { ...answer, data: quotePlainTxt(answer["data"]) }
      : answer,
  );
  return Option.getOrElse(encodeJson({ ...parsed.value, Answer: answers }), () => body);
};

/** The answer of one provider. */
const askProvider = (
  provider: Provider,
  name: string,
): Effect.Effect<DnsAnswer, DnsLookupFailed, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const failure = new DnsLookupFailed({ reason: "resolver_failure" });
    const client = yield* HttpClient.HttpClient;
    const url = `${provider.endpoint}?name=${encodeURIComponent(name)}&type=TXT`;
    const response = yield* client
      .execute(
        HttpClientRequest.get(url).pipe(
          HttpClientRequest.setHeader("accept", "application/dns-json"),
        ),
      )
      .pipe(Effect.mapError(() => failure));
    if (response.status !== 200) {
      return yield* failure;
    }
    const bytes = yield* collectCapped(response.stream, MAX_DNS_BODY_BYTES, () => failure).pipe(
      Effect.mapError(() => failure),
    );
    const answer = yield* parseDnsJson(quotedBody(new TextDecoder().decode(bytes), provider.txt));
    return answer === undefined ? yield* failure : answer;
  });

const hex = (bytes: Uint8Array): string =>
  Arr.join(
    Arr.map(Arr.fromIterable(bytes), (byte) => Str.padStart(2, "0")(byte.toString(16))),
    "",
  );

/** One record as a comparable text: owner name, type and the joined data bytes. */
const recordKey = (record: DnsAnswer["records"][number]): string => {
  const owner = Str.toLowerCase(Str.replace(/\.$/u, "")(record.name));
  return `${owner}|${record.type}|${Arr.join(Arr.map(record.data, hex), "")}`;
};

/** True when two answers have the same rcode and the same set of records. */
const answersAgree = (left: DnsAnswer, right: DnsAnswer): boolean => {
  const keys = (answer: DnsAnswer): ReadonlyArray<string> =>
    Arr.sort(Arr.map(answer.records, recordKey), (a: string, b: string) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
  const leftKeys = keys(left);
  const rightKeys = keys(right);
  return (
    left.rcode === right.rcode &&
    leftKeys.length === rightKeys.length &&
    Arr.every(leftKeys, (key, index) => key === rightKeys[index])
  );
};

const LABEL = /^[A-Za-z0-9_](?:[A-Za-z0-9_-]{0,61}[A-Za-z0-9_])?$/u;

/** True for a query name within the DNS limits: at most 253 bytes, labels of 1 to 63 characters. */
const isQueryName = (name: string): boolean => {
  const labels = Str.split(".")(Str.replace(/\.$/u, "")(name));
  return name !== "" && name.length <= 253 && Arr.every(labels, (label) => LABEL.test(label));
};

/** The agreed answer of both providers, or the failure of the lookup. */
const lookupTxtTwice = (
  name: string,
): Effect.Effect<DnsAnswer, DnsLookupFailed, HttpClient.HttpClient> =>
  isQueryName(name)
    ? askBoth(name)
    : Effect.fail(new DnsLookupFailed({ reason: "resolver_failure" }));

/** The agreed answer of both providers. */
const askBoth = (name: string): Effect.Effect<DnsAnswer, DnsLookupFailed, HttpClient.HttpClient> =>
  Effect.all(
    Arr.map(DNS_PROVIDERS, (provider) => askProvider(provider, name)),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.flatMap(([first, second]) =>
      first !== undefined && second !== undefined && answersAgree(first, second)
        ? Effect.succeed(first)
        : Effect.fail(new DnsLookupFailed({ reason: "resolver_disagreement" })),
    ),
    Effect.timeoutOrElse({
      duration: DNS_TIMEOUT_MS,
      orElse: () => Effect.fail(new DnsLookupFailed({ reason: "timeout" })),
    }),
  );

/** The resolver layer on an HTTP client. The Worker gives it the fetch client. */
export const dnsOverHttpsLayer: Layer.Layer<DnsResolver, never, HttpClient.HttpClient> =
  Layer.effect(
    DnsResolver,
    Effect.map(Effect.context<HttpClient.HttpClient>(), (context) =>
      DnsResolver.of({
        lookupTxt: (name) => lookupTxtTwice(name).pipe(Effect.provideContext(context)),
      }),
    ),
  );
