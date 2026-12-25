/**
 * Single owner of methodology version generation and capability lookups.
 *
 * A methodology version belongs to either the headline generation (starting
 * with `2027-01`) or the legacy Elixir generation. Product code queries this
 * module instead of testing equality against a version string.
 */
import * as Arr from "effect/Array";
import type { HeadlineVersion } from "./headline-scoring.ts";
import { version202701 } from "./methodology-2027-01.ts";

/** The methodology generation of a scan or catalog version. */
export type VersionGeneration =
  | { readonly _tag: "headline"; readonly spec: HeadlineVersion }
  | { readonly _tag: "legacy" };

/** Every methodology version of the headline generation, newest first. */
export const headlineVersions: ReadonlyArray<HeadlineVersion> = [version202701];

const headlineByVersion: ReadonlyMap<string, HeadlineVersion> = new Map(
  Arr.map(headlineVersions, (spec) => [spec.version, spec] as const),
);

/** The headline specification of a methodology version, or `undefined` for legacy or unknown versions. */
export const headlineSpecOf = (version: string | null | undefined): HeadlineVersion | undefined =>
  typeof version === "string" ? headlineByVersion.get(version) : undefined;

/** The generation of a methodology version. */
export const versionGeneration = (version: string | null | undefined): VersionGeneration => {
  const spec = headlineSpecOf(version);
  return spec === undefined ? { _tag: "legacy" } : { _tag: "headline", spec };
};

/** True when the methodology version belongs to the headline generation. */
export const isHeadlineVersion = (version: string | null | undefined): boolean =>
  versionGeneration(version)._tag === "headline";
