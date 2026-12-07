/**
 * Port of `Discovery.DnsAid`: checkpoint 1.14, DNS for AI Discovery
 * (DNS-AID) records.
 *
 * draft-mozleywilliams-dnsop-dnsaid publishes agent endpoints as SVCB (or
 * HTTPS) records under the `_agents` namespace. The lookups go through DNS
 * over HTTPS (the JSON resolver of Google) with `fetchJson` of the fetcher.
 * No records never lowers the headline score, and a resolver outage gives a
 * skip, not a fail.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { type Checkpoint, reasonCode } from "../../checkpoint.ts";
import { downcase } from "../../elixir.ts";
import { type FetchError, inspectReason } from "../../fetch-errors.ts";
import { Fetcher } from "../../fetcher.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { discoveryPoints } from "./points.ts";

const id = "1.14";
const name = "DNS-AID agent records";
const maxScore = discoveryPoints["1.14"].max;
const resolver = "https://dns.google/resolve";
const svcbType = 64;
const httpsType = 65;
const txtType = 16;
const lookupTimeout = "4 seconds";

type QueryType = "SVCB" | "TXT";

const queries: ReadonlyArray<readonly [prefix: string, type: QueryType]> = [
  ["_index._agents", "SVCB"],
  ["_mcp._agents", "SVCB"],
  ["_a2a._agents", "SVCB"],
  ["_index._agents", "TXT"],
];

const why =
  "DNS-AID publishes agent discovery pointers under the _agents DNS names. This checkpoint detects SVCB or HTTPS answers and accepts an index TXT fallback; it does not verify the advertised service.";

const references = [
  {
    title: "draft-mozleywilliams-dnsop-dnsaid: DNS for AI Discovery",
    url: "https://datatracker.ietf.org/doc/draft-mozleywilliams-dnsop-dnsaid/",
  },
  {
    title: "RFC 9460: SVCB and HTTPS resource records",
    url: "https://www.rfc-editor.org/rfc/rfc9460",
  },
];

export interface DnsRecord {
  readonly name: string;
  readonly type: QueryType;
  readonly data: string;
}

/** A lookup failure: a fetch error, an unexpected document or a timeout. */
type LookupError = FetchError | "unexpected_document" | "timeout";

type Lookup =
  | { readonly ok: true; readonly records: ReadonlyArray<DnsRecord> }
  | { readonly ok: false; readonly error: LookupError };

/** The defect of an answer whose `data` is a list or an object. */
class DnsAnswerNotScalar extends Schema.TaggedError<DnsAnswerNotScalar>()(
  "@isagentready/scanner/DnsAnswerNotScalar",
  {},
) {}

const inspectLookupError = (error: LookupError): string =>
  typeof error === "string" ? `:${error}` : inspectReason(error);

/**
 * `Kernel.to_string/1` of the `data` value. A list or a map makes the Elixir
 * lookup crash, so the port dies, and the probe becomes the timeout result.
 */
const dataText = (data: JsonValue | undefined): Effect.Effect<string> => {
  if (data === undefined || data === null) {
    return Effect.succeed("");
  }
  if (typeof data === "string" || typeof data === "number" || typeof data === "boolean") {
    return Effect.succeed(String(data));
  }
  return Effect.die(new DnsAnswerNotScalar({}));
};

const matchingAnswer = (answer: JsonValue, type: QueryType): boolean => {
  if (!isJsonObject(answer)) {
    return false;
  }
  const recordType = answer["type"];
  return type === "SVCB"
    ? recordType === svcbType || recordType === httpsType
    : recordType === txtType;
};

/** `resolve/4`: one DoH lookup. A status without an answer list is NXDOMAIN or NODATA. */
const resolve = (
  zone: string,
  prefix: string,
  type: QueryType,
): Effect.Effect<Lookup, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const recordName = `${prefix}.${zone}`;
    const document = yield* Effect.result(
      fetcher.fetchJson(`${resolver}?name=${recordName}&type=${type}`),
    );
    if (document._tag === "Failure") {
      return { ok: false, error: document.failure };
    }
    const value = document.success;
    const answers = isJsonObject(value) ? value["Answer"] : undefined;
    if (isJsonArray(answers)) {
      const records = yield* Effect.forEach(
        Arr.filter(answers, (answer) => matchingAnswer(answer, type)),
        (answer) =>
          Effect.map(
            dataText(isJsonObject(answer) ? answer["data"] : undefined),
            (data): DnsRecord => ({ name: recordName, type, data }),
          ),
      );
      return { ok: true, records };
    }
    return isJsonObject(value) && Number.isInteger(value["Status"])
      ? { ok: true, records: [] }
      : { ok: false, error: "unexpected_document" };
  });

/**
 * `resolve_all/2`: the four lookups run at the same time, each with its own
 * 4-second bound. When every lookup fails, nothing can be concluded.
 */
const resolveAll = (
  zone: string,
): Effect.Effect<
  | { readonly ok: true; readonly records: ReadonlyArray<DnsRecord> }
  | { readonly ok: false; readonly reason: string },
  never,
  Fetcher
> =>
  Effect.map(
    Effect.forEach(
      queries,
      ([prefix, type]) =>
        resolve(zone, prefix, type).pipe(
          Effect.timeoutOption(lookupTimeout),
          Effect.map((lookup): Lookup =>
            Option.isSome(lookup) ? lookup.value : { ok: false, error: "timeout" },
          ),
        ),
      { concurrency: queries.length },
    ),
    (outcomes) => {
      const first = outcomes[0];
      if (Arr.every(outcomes, (outcome) => !outcome.ok) && first !== undefined && !first.ok) {
        return { ok: false, reason: `resolver_error:${inspectLookupError(first.error)}` };
      }
      return {
        ok: true,
        records: Arr.flatMap(outcomes, (outcome) => (outcome.ok ? outcome.records : [])),
      };
    },
  );

const codeExample = (
  zone: string,
): string => `; DNS-AID example: use only names for services you expose.
; This example assumes HTTPS over h2 on port 443 at ${zone}.
_index._agents.${zone}. 3600 IN SVCB 1 ${zone}. alpn="h2" port=443
_mcp._agents.${zone}.   3600 IN SVCB 1 ${zone}. alpn="h2" port=443
_a2a._agents.${zone}.   3600 IN SVCB 1 ${zone}. alpn="h2" port=443`;

const missing = (zone: string): Checkpoint => ({
  id,
  name,
  status: "fail",
  score: 0,
  max_score: maxScore,
  reason_code: "dns_aid_records_missing",
  observed: { zone },
  details:
    "No DNS-AID records found: _index._agents, _mcp._agents and _a2a._agents under %{zone} return no SVCB, HTTPS or TXT answers.",
  details_bindings: { zone },
  recommendation:
    "Publish an SVCB record under `_index._agents.%{zone}` for your agent index. Add `_mcp._agents.%{zone}` and `_a2a._agents.%{zone}` only for protocols you serve. An index TXT fallback may coexist with a direct SVCB record.",
  recommendation_bindings: { zone },
  why,
  code_example: codeExample(zone),
  references,
});

const found = (records: ReadonlyArray<DnsRecord>, zone: string): Checkpoint => {
  const names = Arr.dedupe(Arr.map(records, (record) => record.name));
  const svcb = Arr.some(records, (record) => record.type === "SVCB");
  const status = svcb ? "pass" : "partial";
  return {
    id,
    name,
    status,
    score: svcb ? maxScore : discoveryPoints["1.14"].partial,
    max_score: maxScore,
    reason_code: reasonCode(status, "dns_aid_txt_only"),
    observed: { zone, names },
    details: svcb
      ? "Found DNS-AID SVCB/HTTPS records for %{names}."
      : "Found only a TXT fallback record for %{names}; the draft prefers SVCB records.",
    details_bindings: { names: Arr.join(names, ", "), zone },
    recommendation: svcb
      ? null
      : "Keep the TXT fallback and add a direct SVCB record under the _agents namespace for a service you expose. The current check awards full credit for SVCB presence; it does not validate its parameters or endpoint.",
    why,
    code_example: svcb ? null : codeExample(zone),
    references,
    evidence: {
      records: Arr.map(records, (record) => ({
        name: record.name,
        type: record.type,
        data: record.data,
      })),
    },
  };
};

const skip = (zone: string, reason: string): Checkpoint => ({
  id,
  name,
  status: "skip",
  score: 0,
  max_score: 0,
  details: "DNS-AID lookup for %{zone} was not performed (%{reason}).",
  details_bindings: { zone, reason },
  recommendation: null,
  why,
  code_example: null,
  references,
});

/** `check/2`: resolves the DNS-AID names of `domain` and scores the result. */
export const checkDnsAid = (domain: string): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.gen(function* () {
    const lowered = downcase(domain);
    const zone = Str.startsWith(lowered, "www.") ? Str.slice(lowered, 4) : lowered;
    const fetcher = yield* Fetcher;
    if (!fetcher.supports("fetchJson")) {
      return skip(zone, "resolver_unavailable");
    }
    const resolved = yield* resolveAll(zone);
    if (!resolved.ok) {
      return skip(zone, resolved.reason);
    }
    return resolved.records.length === 0 ? missing(zone) : found(resolved.records, zone);
  });
