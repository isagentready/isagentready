/**
 * The probe set registry and its manifest. The expected values are the
 * answers of `ProbeSets.current/0` and `GET /api/v1/discoverability/probe-set`
 * of Phoenix.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import { probeSetManifest } from "../src/Manifest.ts";
import { canonicalSerialization, PROBE_SET_HASH, probeOf } from "../src/ProbeSets.ts";

describe("the probe set registry", () => {
  it.effect("hashes its canonical serialization to the published hash", () =>
    Effect.gen(function* () {
      expect(canonicalSerialization()).toBe(
        '{"version":"2026-08-24","probes":[{"key":"brand_discovery","prompt":"Find the official website for this organization or product.","same_site_citation_required":true,"allow_subdomains":false},{"key":"developer_discovery","prompt":"Find the official developer documentation or API entry point for this site.","same_site_citation_required":true,"allow_subdomains":true},{"key":"recommendation_presence","prompt":"Describe when this website is relevant to a user asking for its category.","same_site_citation_required":false,"allow_subdomains":false}]}',
      );
      const digest = yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalSerialization())),
      );
      expect(Hex.encode(new Uint8Array(digest))).toBe(PROBE_SET_HASH);
    }),
  );

  it("finds a known probe and refuses every other key", () => {
    expect(Option.map(probeOf("developer_discovery"), (probe) => probe.allow_subdomains)).toEqual(
      Option.some(true),
    );
    expect(Option.isNone(probeOf("nope"))).toBe(true);
    expect(Option.isNone(probeOf(1))).toBe(true);
  });

  it("describes the probe set with the limits of an import", () => {
    expect(probeSetManifest()).toMatchObject({
      schema_version: "1",
      probe_set_version: "2026-08-24",
      probe_set_hash: "0f2f5863531e7b5a61454bfe84800a82ffc71aa323d4e4f6535aae65f8f566af",
      hash_algorithm: "sha256",
      statuses: ["found", "not_found", "ambiguous", "error"],
      limits: {
        max_answer_summary_bytes: 2000,
        max_citation_url_bytes: 2048,
        max_evidence_bytes: 4000,
        max_observations: 20,
        max_provenance_bytes: 4000,
      },
    });
  });
});
