/**
 * Port of `Isagentready.Scanning.HtmlMetadata`: shared extraction of JSON-LD
 * metadata.
 */
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "./json.ts";
import { asciiSpace } from "./regex.ts";
import { pushReversed } from "./stack.ts";
import { elementBlocks } from "./text-scan.ts";

// The type attribute of `~r/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>(.*?)<\/script>/si`.
const jsonLdType = new RegExp(
  `type${asciiSpace}*=${asciiSpace}*["']application/ld\\+json["']`,
  "gi",
);

const schemaContextUrls: ReadonlySet<string> = new Set([
  "http://schema.org",
  "http://schema.org/",
  "https://schema.org",
  "https://schema.org/",
]);

/**
 * `HtmlMetadata.json_ld_scripts/1`: the raw text of every
 * `application/ld+json` script, in page order. Parse errors stay visible.
 */
export const jsonLdScripts = (html: string): ReadonlyArray<string> =>
  Arr.map(elementBlocks(html, "script", jsonLdType), (block) =>
    Str.slice(html, block.contentStart, block.contentEnd),
  );

/** `HtmlMetadata.parse_json_ld/1`: the blocks that decode as JSON. */
export const parseJsonLd = (html: unknown): ReadonlyArray<JsonValue> =>
  typeof html === "string"
    ? Arr.flatMap(jsonLdScripts(html), (script) => {
        const decoded = decodeJson(script);
        return Result.isSuccess(decoded) ? [decoded.success] : [];
      })
    : [];

// The JSON-LD of a page is hostile input. The walks below use their own
// stack, so a deep document cannot overflow the call stack.

const extractEntities = (value: JsonValue): ReadonlyArray<Readonly<Record<string, JsonValue>>> => {
  const entities: Array<Readonly<Record<string, JsonValue>>> = [];
  const stack: Array<JsonValue> = [value];
  while (stack.length > 0) {
    const current = stack.pop();
    if (isJsonArray(current)) {
      pushReversed(stack, current);
    } else if (isJsonObject(current)) {
      const graph = current["@graph"];
      if (isJsonArray(graph)) {
        pushReversed(stack, graph);
      } else {
        entities.push(current);
      }
    }
  }
  return entities;
};

/**
 * `HtmlMetadata.flatten_entities/1`: a flat list of entity objects, with
 * `@graph` containers expanded.
 */
export const flattenEntities = (
  blocks: ReadonlyArray<JsonValue>,
): ReadonlyArray<Readonly<Record<string, JsonValue>>> => Arr.flatMap(blocks, extractEntities);

const applyContextItem = (context: JsonValue | undefined, inherited: boolean): boolean => {
  if (typeof context === "string") {
    return schemaContextUrls.has(context);
  }
  if (context === null || context === undefined) {
    return false;
  }
  if (isJsonObject(context) && context["@vocab"] !== undefined) {
    const vocab = context["@vocab"];
    return typeof vocab === "string" && schemaContextUrls.has(vocab);
  }
  return inherited;
};

/** A context list applies its items in order. A nested list is the same as its items in place. */
const applyContext = (context: JsonValue | undefined, inherited: boolean): boolean => {
  let active = inherited;
  const stack: Array<JsonValue | undefined> = [context];
  while (stack.length > 0) {
    const current = stack.pop();
    if (isJsonArray(current)) {
      pushReversed(stack, current);
    } else {
      active = applyContextItem(current, active);
    }
  }
  return active;
};

/** `HtmlMetadata.schema_context?/1`: a local JSON-LD context explicitly selects Schema.org. */
export const isSchemaContext = (context: JsonValue | undefined): boolean =>
  applyContext(context, false);

/** Whether a context defines a matching term, such as `{"Hotel": "https://other.example/Hotel"}`. */
const definesTerm = (context: JsonValue, matches: (term: string) => boolean): boolean => {
  const stack: Array<JsonValue> = [context];
  while (stack.length > 0) {
    const current = stack.pop();
    if (isJsonArray(current)) {
      pushReversed(stack, current);
    } else if (isJsonObject(current) && Arr.some(Rec.keys<string, JsonValue>(current), matches)) {
      return true;
    }
  }
  return false;
};

/**
 * Whether a node inside a Schema.org node keeps the Schema.org vocabulary with
 * its own context. A context that defines terms can change the meaning of a
 * type or a property, so it does not count.
 */
export const keepsSchemaContext = (context: JsonValue): boolean =>
  applyContext(context, true) && !definesTerm(context, (term) => term[0] !== "@");

/**
 * Whether the terms keep their Schema.org meaning in a node inside a
 * Schema.org node. The context can define other terms.
 */
export const keepsSchemaTerms = (context: JsonValue, terms: ReadonlyArray<string>): boolean =>
  applyContext(context, true) && !definesTerm(context, (term) => Arr.contains(terms, term));

interface ScopedValue {
  readonly value: JsonValue;
  readonly inherited: boolean;
}

const extractSchemaEntities = (
  value: JsonValue,
  inherited: boolean,
): ReadonlyArray<Readonly<Record<string, JsonValue>>> => {
  const entities: Array<Readonly<Record<string, JsonValue>>> = [];
  const stack: Array<ScopedValue> = [{ value, inherited }];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) {
      break;
    }
    const scoped = current.value;
    if (isJsonArray(scoped)) {
      pushReversed(
        stack,
        Arr.map(scoped, (item) => ({ value: item, inherited: current.inherited })),
      );
    } else if (isJsonObject(scoped)) {
      const active =
        scoped["@context"] !== undefined
          ? applyContext(scoped["@context"], current.inherited)
          : current.inherited;
      const graph = scoped["@graph"];
      if (isJsonArray(graph)) {
        pushReversed(
          stack,
          Arr.map(graph, (item) => ({ value: item, inherited: active })),
        );
      } else if (active) {
        entities.push(scoped);
      }
    }
  }
  return entities;
};

/** `HtmlMetadata.flatten_schema_entities/1`: only entities whose vocabulary is explicitly Schema.org. */
export const flattenSchemaEntities = (
  blocks: ReadonlyArray<JsonValue>,
): ReadonlyArray<Readonly<Record<string, JsonValue>>> =>
  Arr.flatMap(blocks, (block) => extractSchemaEntities(block, false));
