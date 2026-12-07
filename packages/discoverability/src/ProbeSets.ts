/**
 * The registry of the provider-neutral discoverability probes. Port of
 * `Isagentready.Discoverability.ProbeSets`: one immutable probe set, its
 * canonical serialization and the SHA-256 of that serialization. An
 * imported observation batch names the version and the hash, so a change
 * of the probes needs a new version.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** One probe: a question that an agent answers about a site. */
export interface Probe {
  readonly key: string;
  readonly prompt: string;
  readonly same_site_citation_required: boolean;
  readonly allow_subdomains: boolean;
}

export const PROBE_SET_VERSION = "2026-08-24";

export const PROBES: ReadonlyArray<Probe> = [
  {
    key: "brand_discovery",
    prompt: "Find the official website for this organization or product.",
    same_site_citation_required: true,
    allow_subdomains: false,
  },
  {
    key: "developer_discovery",
    prompt: "Find the official developer documentation or API entry point for this site.",
    same_site_citation_required: true,
    allow_subdomains: true,
  },
  {
    key: "recommendation_presence",
    prompt: "Describe when this website is relevant to a user asking for its category.",
    same_site_citation_required: false,
    allow_subdomains: false,
  },
];

const encodeString = Schema.encodeOption(Schema.fromJsonString(Schema.String));

/** A JSON string literal, as `Jason.encode!/1` writes a string. */
const jsonString = (value: string): string => Option.getOrElse(encodeString(value), () => '""');

/**
 * `canonical_serialization/0`: the exact bytes that the hash covers. The
 * keys stay in this order; the order of a JSON encoder must not change it.
 */
export const canonicalSerialization = (): string =>
  `{"version":${jsonString(PROBE_SET_VERSION)},"probes":[${Arr.join(
    Arr.map(
      PROBES,
      (probe) =>
        `{"key":${jsonString(probe.key)},"prompt":${jsonString(probe.prompt)},"same_site_citation_required":${String(probe.same_site_citation_required)},"allow_subdomains":${String(probe.allow_subdomains)}}`,
    ),
    ",",
  )}]}`;

/**
 * The SHA-256 of `canonicalSerialization`, in lower-case hex. A test checks
 * it against the bytes; it is a constant because the registry is.
 */
export const PROBE_SET_HASH = "0f2f5863531e7b5a61454bfe84800a82ffc71aa323d4e4f6535aae65f8f566af";

/** `fetch_probe/1`: a known probe key, or `None`. */
export const probeOf = (key: unknown): Option.Option<Probe> =>
  typeof key === "string" ? Arr.findFirst(PROBES, (probe) => probe.key === key) : Option.none();
