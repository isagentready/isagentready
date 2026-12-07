/**
 * The checks of the raw payload before normalization: `preflight_payload/1`
 * and `reject_secret_material/1`. Both walk the tree with their own stack.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import { byteSize, elixirMapEntries } from "@isagentready/scanner/elixir";
import { pushReversed } from "@isagentready/scanner/stack";
import { JsonNumber } from "@isagentready/scanner/json";
import type { Tree, TreeObject } from "./Canonical.ts";
import { isCredentialAssignment, isCredentialValue, isSecretKey } from "./Secrets.ts";

const maxRawNodes = 1_024;
const maxRawBytes = 65_536;
const maxRawDepth = 8;
const maxRawCollectionEntries = 64;

/** A refusal of the preflight. */
type PreflightError = "payload_too_large" | "payload_too_deep";

/** True for a JSON array. */
export const isList = (value: Tree): value is ReadonlyArray<Tree> => Arr.isArray(value);

/** True for a JSON object. */
export const isObject = (value: Tree): value is TreeObject =>
  value !== null && typeof value === "object" && !isList(value) && !(value instanceof JsonNumber);

/**
 * The entries of an object in the order that an Elixir map iterates. A map
 * of more than 32 keys iterates in hash order, which the port does not
 * reproduce; it then also sorts by key.
 */
export const entriesOf = (value: TreeObject): ReadonlyArray<readonly [string, Tree]> =>
  elixirMapEntries<Tree>(Rec.toEntries(value));

/** A step of the preflight: a value at a depth, or a key. */
type Visit =
  | { readonly kind: "value"; readonly value: Tree; readonly depth: number }
  | { readonly kind: "key"; readonly key: string };

/** The nodes and bytes of a visit, or the refusal of a collection. */
const usageOf = (
  visit: Visit,
): { readonly bytes: number; readonly children: ReadonlyArray<Visit> } | PreflightError => {
  if (visit.kind === "key") {
    return { bytes: byteSize(visit.key), children: [] };
  }
  const { value, depth } = visit;
  if (depth > maxRawDepth) {
    return "payload_too_deep";
  }
  if (typeof value === "string") {
    return { bytes: byteSize(value), children: [] };
  }
  if (isList(value)) {
    return value.length > maxRawCollectionEntries
      ? "payload_too_large"
      : {
          bytes: 0,
          children: Arr.map(value, (child) => ({ kind: "value", value: child, depth: depth + 1 })),
        };
  }
  if (isObject(value)) {
    // Elixir checks `map_size/1` first; the sort of the keys comes after.
    if (Rec.size(value) > maxRawCollectionEntries) {
      return "payload_too_large";
    }
    const entries = entriesOf(value);
    return {
      bytes: 0,
      children: Arr.flatMap(entries, ([key, child]): ReadonlyArray<Visit> => [
        { kind: "key", key },
        { kind: "value", value: child, depth: depth + 1 },
      ]),
    };
  }
  return { bytes: 0, children: [] };
};

/**
 * Port of `preflight_payload/1`: at most 1,024 nodes (each value and each key),
 * 65,536 bytes of keys and strings, depth 8 and 64 entries per collection.
 * The walk visits the values in the order of Elixir, so the first refusal is
 * the same.
 */
export const preflight = (payload: Tree): PreflightError | undefined => {
  const stack: Array<Visit> = [{ kind: "value", value: payload, depth: 0 }];
  let nodes = 0;
  let bytes = 0;
  for (let visit = stack.pop(); visit !== undefined; visit = stack.pop()) {
    const usage = usageOf(visit);
    if (typeof usage === "string") {
      return usage;
    }
    nodes += 1;
    bytes += usage.bytes;
    if (nodes > maxRawNodes || bytes > maxRawBytes) {
      return "payload_too_large";
    }
    pushReversed(stack, usage.children);
  }
  return undefined;
};

/** Port of `contains_secret_material?/1`: a secret key, a credential or a credential assignment. */
export const containsSecretMaterial = (payload: Tree): boolean => {
  const stack: Array<Tree> = [payload];
  for (let value = stack.pop(); value !== undefined; value = stack.pop()) {
    if (isSecretValue(value)) {
      return true;
    }
    stack.push(...childrenOf(value));
  }
  return false;
};

/** A text with a credential, or an object with a secret key. */
const isSecretValue = (value: Tree): boolean => {
  if (typeof value === "string") {
    return isCredentialValue(value) || isCredentialAssignment(value);
  }
  return isObject(value) && Arr.some(Rec.keys(value), isSecretKey);
};

/** The values of a list or an object. */
const childrenOf = (value: Tree): ReadonlyArray<Tree> => {
  if (isList(value)) {
    return value;
  }
  return isObject(value) ? Rec.values(value) : [];
};
