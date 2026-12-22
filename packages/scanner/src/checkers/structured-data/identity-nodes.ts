/**
 * The identity nodes of `ia.site-identity-schema` (`2027-01`): which JSON-LD
 * nodes can identify the site, and which of them the checkpoint reports.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { downcase, trim } from "../../elixir.ts";
import { keepsSchemaContext } from "../../html-metadata.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { pushReversed } from "../../stack.ts";
import { trimTrailingSlashes } from "../../text.ts";
import { getTypes, hasProp, type JsonObject, prop, usableText } from "./json-ld.ts";
import { isOrganizationType } from "./organization-types.ts";

/** `WebSite`, `Organization`, or a schema.org subtype of `Organization`. */
export const isSiteIdentityType = (type: string): boolean =>
  type === "WebSite" || isOrganizationType(type);

const isIdentityNode = (node: JsonObject): boolean => Arr.some(getTypes(node), isSiteIdentityType);

/** A text, a number, or a JSON-LD value object or language map with a text. */
const hasText = (value: JsonValue): boolean => {
  if (isJsonObject(value)) {
    const literal = prop(value, "@value");
    return literal === undefined ? Arr.some(Rec.values(value), usableText) : usableText(literal);
  }
  return typeof value === "number" || usableText(value);
};

/** The values of a property: JSON-LD gives one value or a list the same meaning. */
const valuesOf = (node: JsonObject, key: string): ReadonlyArray<JsonValue> => {
  const value = prop(node, key);
  if (value === undefined) {
    return [];
  }
  return isJsonArray(value) ? value : [value];
};

/** A blank or empty `name` counts as no name. */
const withUsableName = (node: JsonObject): JsonObject =>
  Arr.some(valuesOf(node, "name"), hasText) ? node : Rec.remove(node, "name");

const withoutWww = (host: string): string =>
  Str.startsWith(host, "www.") ? Str.slice(host, 4) : host;

const maxUrlLength = 2_048;
const maxUrlValues = 10;

/**
 * An HTTP(S) URL or a path from the root. A placeholder such as "x" is not a
 * URL of the site. A browser drops a control character and reads a backslash
 * as a slash, so a value with one of them can go to another host.
 */
const siteUrlPattern = /^(?:https?:)?\/[^\\\p{Cc}]*$/iu;

/** The URLs of the `url` property: a text or a node reference, one or a list. */
const nodeUrls = (node: JsonObject, pageUrl: string): ReadonlyArray<URL> =>
  Arr.flatMap(Arr.take(valuesOf(node, "url"), maxUrlValues), (item) => {
    const value = isJsonObject(item) ? prop(item, "@id") : item;
    if (typeof value !== "string" || value.length > maxUrlLength) {
      return [];
    }
    const text = trim(value);
    const url = siteUrlPattern.test(text) ? URL.parse(text, pageUrl) : null;
    return url === null ? [] : [url];
  });

/** The path and the query, without the end slashes of the path. */
const pageOf = (url: URL): string => `${trimTrailingSlashes(url.pathname)}${url.search}`;

interface NestedNode {
  readonly node: JsonObject;
  /** The node is the `publisher` of an entity itself, not of an item inside it. */
  readonly publisher: boolean;
}

/** The keys whose value is not a node: a context definition and a literal. */
const isNodeKey = (key: string): boolean => key !== "@context" && key !== "@value";

/** The values directly inside a list or an object. */
const childValues = (value: JsonValue): ReadonlyArray<JsonValue> => {
  if (isJsonArray(value)) {
    return value;
  }
  return isJsonObject(value)
    ? Arr.map(
        Arr.filter(Rec.toEntries(value), ([key]) => isNodeKey(key)),
        ([, item]) => item,
      )
    : [];
};

/** A nested node with its own context that is not schema.org has another meaning. */
const leavesSchema = (value: JsonValue): boolean => {
  const context = isJsonObject(value) ? prop(value, "@context") : undefined;
  return context !== undefined && !keepsSchemaContext(context);
};

/** Each identity node inside an entity, in document order. */
const nestedIdentityNodes = (entities: ReadonlyArray<JsonObject>): ReadonlyArray<NestedNode> => {
  const publishers = new Set(Arr.flatMap(entities, (entity) => valuesOf(entity, "publisher")));
  const found: Array<NestedNode> = [];
  const stack: Array<JsonValue> = [];
  pushReversed(stack, Arr.flatMap(entities, childValues));
  while (stack.length > 0) {
    const value = stack.pop();
    if (value === undefined || leavesSchema(value)) {
      continue;
    }
    if (isJsonObject(value) && isIdentityNode(value)) {
      found.push({ node: withUsableName(value), publisher: publishers.has(value) });
    }
    pushReversed(stack, childValues(value));
  }
  return found;
};

export interface SiteIdentityNodes {
  /** The nodes that the checkpoint reports. */
  readonly nodes: ReadonlyArray<JsonObject>;
  /** The nodes have a `name` and a `url` on the host of the site. */
  readonly own: boolean;
}

/**
 * The identity nodes of a homepage. Each entity of an identity type counts. A
 * node inside an entity counts in two cases only, because a list of hotels or
 * sellers does not identify the site:
 *
 * - it is the `publisher` of the entity;
 * - its `url` is the root of the site or the homepage itself.
 *
 * Without an identity of the site, the nodes are those that the owner must
 * repair: a node of this site that lacks a name goes before all other nodes.
 */
export const siteIdentityNodes = (
  entities: ReadonlyArray<JsonObject>,
  domain: string,
  pageUrl: string,
): SiteIdentityNodes => {
  const page = URL.parse(pageUrl);
  const homePages = page === null ? [""] : ["", pageOf(page)];
  const siteHost = withoutWww(downcase(domain));
  const siteUrls = (node: JsonObject): ReadonlyArray<URL> =>
    Arr.filter(nodeUrls(node, pageUrl), (url) => withoutWww(url.hostname) === siteHost);
  const isOwn = (node: JsonObject): boolean => siteUrls(node).length > 0;
  const isComplete = (node: JsonObject): boolean => hasProp(node, "name") && isOwn(node);

  const top = Arr.map(Arr.filter(entities, isIdentityNode), withUsableName);
  const topOwn = Arr.filter(top, isComplete);
  if (topOwn.length > 0) {
    return { nodes: topOwn, own: true };
  }
  const nested = Arr.map(
    Arr.filter(
      nestedIdentityNodes(entities),
      ({ node, publisher }) =>
        publisher || Arr.some(siteUrls(node), (url) => homePages.includes(pageOf(url))),
    ),
    ({ node }) => node,
  );
  const nestedOwn = Arr.filter(nested, isComplete);
  if (nestedOwn.length > 0) {
    return { nodes: nestedOwn, own: true };
  }
  const nameless = Arr.filter([...top, ...nested], isOwn);
  if (nameless.length > 0) {
    return { nodes: nameless, own: false };
  }
  return { nodes: top.length > 0 ? top : nested, own: false };
};
