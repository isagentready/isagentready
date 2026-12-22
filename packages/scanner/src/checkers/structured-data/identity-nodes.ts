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
import { parseUri, type Uri } from "../../uri.ts";
import { getTypes, hasProp, type JsonObject, prop, usableSchemaValue } from "./json-ld.ts";
import { isOrganizationType } from "./organization-types.ts";

/** `WebSite`, `Organization`, or a schema.org subtype of `Organization`. */
export const isSiteIdentityType = (type: string): boolean =>
  type === "WebSite" || isOrganizationType(type);

const isIdentityNode = (node: JsonObject): boolean => Arr.some(getTypes(node), isSiteIdentityType);

/** A blank or empty `name` counts as no name. */
const withUsableName = (node: JsonObject): JsonObject =>
  usableSchemaValue(prop(node, "name")) ? node : Rec.remove(node, "name");

const withoutWww = (host: string): string =>
  Str.startsWith(host, "www.") ? Str.slice(host, 4) : host;

const withoutEndSlash = (path: string | undefined): string => trimTrailingSlashes(path ?? "");

/** A path that starts with one slash. A browser reads a backslash as a slash, so it is not valid. */
const rootRelative = /^\/(?![/\\])[^\\]*$/;

/**
 * The host and the path of a `url` value. A root-relative path is on the host
 * of the page. Another relative value, such as a placeholder "x", has no host.
 */
const nodeLocation = (
  node: JsonObject,
  page: Uri,
): { readonly host: string; readonly path: string | undefined } | undefined => {
  const url = prop(node, "url");
  if (typeof url !== "string") {
    return undefined;
  }
  const value = trim(url);
  const uri = parseUri(value);
  const host = rootRelative.test(value) ? page.host : uri.host;
  return host === undefined ? undefined : { host, path: uri.path };
};

interface NestedValue {
  readonly key: string;
  readonly value: JsonValue;
}

/** The keys whose value is not a node: a context definition and a literal. */
const isNodeKey = (key: string): boolean => key !== "@context" && key !== "@value";

const childValues = ({ key, value }: NestedValue): ReadonlyArray<NestedValue> => {
  if (isJsonArray(value)) {
    return Arr.map(value, (item) => ({ key, value: item }));
  }
  return isJsonObject(value)
    ? Arr.map(
        Arr.filter(Rec.toEntries(value), ([name]) => isNodeKey(name)),
        ([name, item]) => ({ key: name, value: item }),
      )
    : [];
};

/** A nested node with its own context that is not schema.org has another meaning. */
const leavesSchema = (value: JsonValue): boolean => {
  const context = isJsonObject(value) ? prop(value, "@context") : undefined;
  return context !== undefined && !keepsSchemaContext(context);
};

/** Each identity node inside an entity, with the property that holds it, in document order. */
const nestedIdentityNodes = (
  entities: ReadonlyArray<JsonObject>,
): ReadonlyArray<{ readonly key: string; readonly node: JsonObject }> => {
  const found: Array<{ readonly key: string; readonly node: JsonObject }> = [];
  const stack: Array<NestedValue> = [];
  pushReversed(
    stack,
    Arr.flatMap(entities, (entity) => childValues({ key: "", value: entity })),
  );
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || leavesSchema(current.value)) {
      continue;
    }
    if (isJsonObject(current.value) && isIdentityNode(current.value)) {
      found.push({ key: current.key, node: withUsableName(current.value) });
    }
    pushReversed(stack, childValues(current));
  }
  return found;
};

export interface SiteIdentityNodes {
  /** The nodes that the checkpoint reports. */
  readonly nodes: ReadonlyArray<JsonObject>;
  /** One of the nodes has a `name` and a `url` on the host of the site. */
  readonly own: boolean;
}

/**
 * The identity nodes of a homepage. Each entity of an identity type counts. A
 * node inside another node counts in two cases only, because a list of hotels
 * or sellers does not identify the site:
 *
 * - it is a `publisher`;
 * - its `url` is the root of the site or the homepage itself.
 *
 * Without an identity of the site, the nodes are those that the owner must
 * repair: a node on this site that lacks a name goes before a complete node of
 * another site.
 */
export const siteIdentityNodes = (
  entities: ReadonlyArray<JsonObject>,
  domain: string,
  pageUrl: string,
): SiteIdentityNodes => {
  const page = parseUri(pageUrl);
  const homePaths = ["", withoutEndSlash(page.path)];
  const siteHost = withoutWww(downcase(domain));
  const sitePath = (node: JsonObject): string | undefined => {
    const location = nodeLocation(node, page);
    return location !== undefined && withoutWww(downcase(location.host)) === siteHost
      ? withoutEndSlash(location.path)
      : undefined;
  };
  const isOwn = (node: JsonObject): boolean => sitePath(node) !== undefined;
  const isComplete = (node: JsonObject): boolean => hasProp(node, "name") && isOwn(node);

  const top = Arr.map(Arr.filter(entities, isIdentityNode), withUsableName);
  if (Arr.some(top, isComplete)) {
    return { nodes: top, own: true };
  }
  const nested = Arr.map(
    Arr.filter(nestedIdentityNodes(entities), ({ key, node }) => {
      const path = sitePath(node);
      return key === "publisher" || (path !== undefined && homePaths.includes(path));
    }),
    ({ node }) => node,
  );
  const complete = Arr.filter(nested, isComplete);
  if (complete.length > 0) {
    return { nodes: complete, own: true };
  }
  const reported = top.length > 0 ? top : nested;
  const hasOtherSite = Arr.some(reported, (node) => hasProp(node, "name") && hasProp(node, "url"));
  const nameless = hasOtherSite ? Arr.filter([...top, ...nested], isOwn) : [];
  return { nodes: nameless.length > 0 ? nameless : reported, own: false };
};
