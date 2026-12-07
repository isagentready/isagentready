/**
 * Port of `Isagentready.Scanning.SurfaceClassifier`: the optional surfaces
 * that successful scanner evidence proves.
 *
 * The commerce surface also uses the storefront heuristic
 * (`Commerce.site?/1`) that starts the commerce checks 4.12 to 4.16 and 4.27.
 * A commerce check that runs is therefore also a check that applies.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { SurfaceClassifier } from "../checker.ts";
import type { CheckerRules } from "../checker-rules.ts";
import { listOf, valueOr } from "../fields.ts";
import { isCommerceSite as isStorefront } from "./agent-protocols/commerce.ts";

export type Surface = "website" | "api" | "auth" | "mcp" | "commerce";

/** `@surface_order`. */
const surfaceOrder: ReadonlyArray<Surface> = ["website", "api", "auth", "mcp", "commerce"];

const liveApiEvidenceIds: ReadonlyArray<string> = ["4.19", "4.20"];
const liveMcpEvidenceIds: ReadonlyArray<string> = ["4.20"];
const commerceSchemaTypes: ReadonlyArray<string> = ["Product", "Offer", "AggregateOffer"];

/**
 * `Commerce.site?/1` of a value that may be absent. The agent protocols
 * commerce module owns the heuristic.
 */
export const isCommerceSite = (html: unknown): boolean =>
  typeof html === "string" && isStorefront(html);

// ── classify/2 ───────────────────────────────────────────────────────────

/** `field/3` of `SurfaceClassifier`: the value of a present key (also `nil`), else the default. */
const field = valueOr;

const checkpointIdOf = (checkpoint: unknown): unknown =>
  field(checkpoint, "id", field(checkpoint, "checkpoint_id", null));

/** `List.wrap/1`. */
const wrap = (value: unknown): ReadonlyArray<unknown> =>
  value === null || value === undefined ? [] : Arr.isArray(value) ? value : [value];

const passedCheckpoints = (categories: ReadonlyArray<unknown>): ReadonlyArray<unknown> =>
  Arr.filter(
    Arr.flatMap(categories, (category) => listOf(field(category, "checkpoints", []))),
    (checkpoint) => field(checkpoint, "status", null) === "pass",
  );

const passedAny = (checkpoints: ReadonlyArray<unknown>, ids: ReadonlyArray<string>): boolean =>
  Arr.some(checkpoints, (checkpoint) => Arr.some(ids, (id) => id === checkpointIdOf(checkpoint)));

/** `surface_evidence?/2`: a checker marked the surface in `details_bindings.surface_evidence`. */
const hasSurfaceEvidence = (checkpoints: ReadonlyArray<unknown>, surface: Surface): boolean =>
  Arr.some(checkpoints, (checkpoint) => {
    const bindings = field(checkpoint, "details_bindings", {});
    return Arr.some(wrap(field(bindings, "surface_evidence", [])), (item) => item === surface);
  });

/**
 * `String.split(types, ~r/\s*,\s*\/)` without a regex: the regex takes
 * quadratic time on a long whitespace run without a comma. The leftmost
 * match takes the whitespace before and after each comma.
 */
const splitTypes = (types: string): ReadonlyArray<string> => {
  const pieces = Str.split(types, ",");
  const last = pieces.length - 1;
  return Arr.map(pieces, (piece, index) => {
    let start = 0;
    let end = piece.length;
    if (index > 0) {
      while (start < end && isAsciiSpace(piece[start] ?? "")) {
        start += 1;
      }
    }
    if (index < last) {
      while (end > start && isAsciiSpace(piece[end - 1] ?? "")) {
        end -= 1;
      }
    }
    return Str.slice(piece, start, end);
  });
};

const isAsciiSpace = (character: string): boolean =>
  character === " " ||
  character === "\t" ||
  character === "\n" ||
  character === "\v" ||
  character === "\f" ||
  character === "\r";

/** `schema_type_present?/2`. */
const isSchemaTypePresent = (types: unknown, schemaType: string): boolean => {
  if (typeof types === "string") {
    return Arr.contains(splitTypes(types), schemaType);
  }
  return Arr.isArray(types) && Arr.some(types, (type) => type === schemaType);
};

/** `structured_commerce?/1`: a passed 2.3 validated a product or offer type. */
const hasStructuredCommerce = (checkpoints: ReadonlyArray<unknown>): boolean =>
  Arr.some(checkpoints, (checkpoint) => {
    if (checkpointIdOf(checkpoint) !== "2.3") {
      return false;
    }
    const types = field(field(checkpoint, "details_bindings", {}), "validated_types", []);
    return Arr.some(commerceSchemaTypes, (type) => isSchemaTypePresent(types, type));
  });

/** The surfaces that a checkpoint of any status advertises (`evidence.advertises`). */
const advertisedSurfaces = (categories: ReadonlyArray<unknown>): ReadonlySet<unknown> =>
  new Set(
    Arr.flatMap(
      Arr.flatMap(categories, (category) => listOf(field(category, "checkpoints", []))),
      (checkpoint) => wrap(field(field(checkpoint, "evidence", {}), "advertises", [])),
    ),
  );

/**
 * The surfaces under the rule `surfaces: "advertised"` of `2027-01`: an
 * interface surface comes from an advertisement, also when the interface
 * is broken, so a broken advertised interface fails inside its category.
 * Commerce keeps the evidence rule; it is informational only.
 */
const classifyAdvertised = (
  html: string,
  categories: ReadonlyArray<unknown>,
): ReadonlyArray<Surface> => {
  const passed = passedCheckpoints(categories);
  const advertised = advertisedSurfaces(categories);
  const detected: Readonly<Record<Surface, boolean>> = {
    website: true,
    api: advertised.has("api"),
    auth: advertised.has("auth"),
    mcp: advertised.has("mcp"),
    commerce:
      hasSurfaceEvidence(passed, "commerce") ||
      hasStructuredCommerce(passed) ||
      isCommerceSite(html),
  };
  return Arr.filter(surfaceOrder, (surface) => detected[surface]);
};

/**
 * `classify/2`: `website` plus the optional surfaces that successful
 * checkpoint evidence proves, in the order of `@surface_order`. The rule
 * `surfaces: "advertised"` reads advertisements instead.
 */
export const classifySurfaces = (
  html: string,
  categories: ReadonlyArray<unknown>,
  rule: CheckerRules["surfaces"] = "passed_evidence",
): ReadonlyArray<Surface> => {
  if (rule === "advertised") {
    return classifyAdvertised(html, categories);
  }
  const passed = passedCheckpoints(categories);
  const detected: Readonly<Record<Surface, boolean>> = {
    website: true,
    api: hasSurfaceEvidence(passed, "api") || passedAny(passed, liveApiEvidenceIds),
    auth: hasSurfaceEvidence(passed, "auth"),
    mcp: hasSurfaceEvidence(passed, "mcp") || passedAny(passed, liveMcpEvidenceIds),
    commerce:
      hasSurfaceEvidence(passed, "commerce") ||
      hasStructuredCommerce(passed) ||
      isCommerceSite(html),
  };
  return Arr.filter(surfaceOrder, (surface) => detected[surface]);
};

/** The registry entry that the scanner calls before each checker and after all of them. */
export const surfaceClassifier: SurfaceClassifier = {
  classify: classifySurfaces,
};
