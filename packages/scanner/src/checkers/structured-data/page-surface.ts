/**
 * The primary surface of a page (editorial, product, local business or
 * service) and the JSON-LD entities that describe it. Port of
 * `page_surface/3` and its helpers in `StructuredDataChecker`.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { CheckerRules } from "../../checker-rules.ts";
import { downcase, trim } from "../../elixir.ts";
import { getAttribute } from "../../html/query.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { mergeUri, newUri, parseUri, type Uri } from "../../uri.ts";
import { getTypes, type JsonObject, prop } from "./json-ld.ts";
import { firstSubtypes, withBaseTypes } from "./schema-subtypes.ts";
import { hasText, preOrder, type TextTree } from "./text-tree.ts";

export type Surface = "editorial" | "product" | "local_business" | "service";

/** `@primary_types`. The order of the types is the order of the recommendation text. */
export const primaryTypes: ReadonlyMap<Surface, ReadonlyArray<string>> = new Map([
  ["editorial", ["Article", "NewsArticle", "BlogPosting"]],
  ["product", ["Product"]],
  ["local_business", ["LocalBusiness"]],
  ["service", ["Service"]],
]);

export const typesOf = (surface: Surface): ReadonlyArray<string> => primaryTypes.get(surface) ?? [];

/** `surface_label/1`. */
export const surfaceLabel = (surface: Surface): string =>
  surface === "local_business" ? "local-business" : surface;

export interface PageSurface {
  readonly surface: Surface | null;
  readonly pageEntities: ReadonlyArray<JsonObject>;
  /** The declared subtype to show for a primary type that the page itself does not name. */
  readonly shownTypes?: ReadonlyMap<string, string>;
}

const emptySurface: PageSurface = { surface: null, pageEntities: [] };

/** `one_surface/1`: the surface when all values name the same one. */
const oneSurface = (surfaces: ReadonlyArray<Surface>): Surface | null => {
  const unique = [...new Set(surfaces)];
  return unique.length === 1 ? (unique[0] ?? null) : null;
};

/** `primary_entity_surface/1`. */
const primaryEntitySurface = (entity: JsonObject): Surface | null =>
  oneSurface(
    Arr.flatMap(getTypes(entity), (type) =>
      Arr.flatMap([...primaryTypes], ([surface, types]) =>
        Arr.contains(types, type) ? [surface] : [],
      ),
    ),
  );

/** `matching_primary_entities/2`. */
const matchingPrimaryEntities = (
  entities: ReadonlyArray<JsonObject>,
  surface: Surface,
): ReadonlyArray<JsonObject> => {
  const required = typesOf(surface);
  return Arr.filter(entities, (entity) =>
    Arr.some(getTypes(entity), (type) => Arr.contains(required, type)),
  );
};

/**
 * `reference_urls/1`: the URL strings of a reference value. A nested list
 * is read with an explicit stack, in document order.
 */
const referenceUrls = (value: JsonValue | undefined): ReadonlyArray<string> => {
  const urls: Array<string> = [];
  const stack: Array<JsonValue | undefined> = [value];
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current === "string") {
      urls.push(current);
    } else if (isJsonArray(current)) {
      for (let index = current.length - 1; index >= 0; index -= 1) {
        stack.push(current[index]);
      }
    } else if (isJsonObject(current)) {
      const id = prop(current, "@id");
      const url = prop(current, "url");
      if (typeof id === "string") {
        urls.push(id);
      } else if (typeof url === "string") {
        urls.push(url);
      }
    }
  }
  return urls;
};

/** `page_references/1`. */
const pageReferences = (entity: JsonObject): ReadonlyArray<string> =>
  Arr.flatMap(["url", "mainEntityOfPage", "@id"], (key) => referenceUrls(prop(entity, key)));

/** `absolute_http_uri/2`. */
const absoluteHttpUri = (value: string, baseUrl: string): Uri | undefined => {
  const base = newUri(baseUrl);
  const reference = newUri(value);
  if (!base.ok || !reference.ok) {
    return undefined;
  }
  const candidate = mergeUri(base.uri, reference.uri);
  return candidate !== undefined &&
    (candidate.scheme === "http" || candidate.scheme === "https") &&
    candidate.host !== undefined
    ? candidate
    : undefined;
};

/** `String.trim_trailing(path, "/")`: removes every trailing slash. */
const trimTrailingSlashes = (path: string): string => {
  let end = path.length;
  while (end > 0 && path[end - 1] === "/") {
    end -= 1;
  }
  return Str.slice(path, 0, end);
};

interface Comparable {
  readonly scheme: string;
  readonly host: string;
  readonly port: number | undefined;
  readonly path: string;
}

/** `comparable_uri/1`. */
const comparableUri = (uri: Uri): Comparable => {
  const path =
    uri.path === undefined || uri.path === "" || uri.path === "/"
      ? "/"
      : trimTrailingSlashes(uri.path);
  const scheme = downcase(uri.scheme ?? "");
  const port = uri.port ?? (scheme === "http" ? 80 : scheme === "https" ? 443 : undefined);
  return { scheme, host: downcase(uri.host ?? ""), port, path };
};

/** `same_document_url?/2`. */
export const sameDocumentUrl = (reference: string, pageUrl: string): boolean => {
  const page = absoluteHttpUri(pageUrl, pageUrl);
  const candidate = page === undefined ? undefined : absoluteHttpUri(reference, pageUrl);
  if (page === undefined || candidate === undefined) {
    return false;
  }
  const left = comparableUri(candidate);
  const right = comparableUri(page);
  return (
    left.scheme === right.scheme &&
    left.host === right.host &&
    left.port === right.port &&
    left.path === right.path
  );
};

/** `entity_bound_to_page?/2`. */
const entityBoundToPage = (entity: JsonObject, pageUrl: string): boolean =>
  Arr.some(pageReferences(entity), (reference) => sameDocumentUrl(reference, pageUrl));

/** `unambiguous_article?/1`: one `article` with an `h1` and a paragraph with text. */
const unambiguousArticle = (tree: TextTree): boolean => {
  const articles = Arr.filter(tree.elements, (element) => element.tag === "article");
  const article = articles[0];
  if (articles.length !== 1 || article === undefined) {
    return false;
  }
  // `Floki.find(article, "h1")` and `Floki.find(article, "p")`: the article itself is a candidate.
  const inside = preOrder([article]);
  return (
    Arr.some(inside, (element) => element.tag === "h1") &&
    Arr.some(inside, (element) => element.tag === "p" && hasText(tree.summaryOf(element)))
  );
};

const ogSurface = (content: string): ReadonlyArray<Surface> => {
  switch (downcase(trim(content))) {
    case "article":
      return ["editorial"];
    case "product":
      return ["product"];
    default:
      return [];
  }
};

const itemtypeSurface = (itemtype: string): ReadonlyArray<Surface> => {
  if (Str.endsWith(itemtype, "/Product")) {
    return ["product"];
  }
  if (Str.endsWith(itemtype, "/LocalBusiness")) {
    return ["local_business"];
  }
  return Str.endsWith(itemtype, "/Service") ? ["service"] : [];
};

/** The values of an attribute, one per element that has it (`Floki.attribute(doc, "[name]", name)`). */
const attributeValues = (tree: TextTree, name: string): ReadonlyArray<string> =>
  Arr.flatMap(tree.elements, (element) => {
    const value = getAttribute(element, name);
    return value === undefined ? [] : [value];
  });

/** `Floki.attribute(doc, ~s(meta[property="og:type"]), "content")`. */
const ogTypes = (tree: TextTree): ReadonlyArray<string> =>
  Arr.flatMap(tree.elements, (element) => {
    const content = getAttribute(element, "content");
    return element.tag === "meta" &&
      getAttribute(element, "property") === "og:type" &&
      content !== undefined
      ? [content]
      : [];
  });

/** `html_primary_surface/1`. */
const htmlPrimarySurface = (tree: TextTree): Surface | null => {
  const article: ReadonlyArray<Surface> = unambiguousArticle(tree) ? ["editorial"] : [];
  return oneSurface([
    ...Arr.flatMap(ogTypes(tree), ogSurface),
    ...Arr.flatMap(attributeValues(tree, "itemtype"), itemtypeSurface),
    ...article,
  ]);
};

/** `html_page_surface/3`. */
const htmlPageSurface = (
  surface: Surface,
  entities: ReadonlyArray<JsonObject>,
  pageUrl: string,
): PageSurface => {
  const matching = matchingPrimaryEntities(entities, surface);
  const bound = Arr.filter(matching, (entity) => entityBoundToPage(entity, pageUrl));
  const only = matching[0];
  if (bound.length === 1) {
    return { surface, pageEntities: bound };
  }
  if (
    bound.length === 0 &&
    matching.length === 1 &&
    only !== undefined &&
    pageReferences(only).length === 0
  ) {
    return { surface, pageEntities: [only] };
  }
  return { surface, pageEntities: [] };
};

/** `json_ld_page_surface/2`. */
const jsonLdPageSurface = (entities: ReadonlyArray<JsonObject>, pageUrl: string): PageSurface => {
  const bound = Arr.filter(
    entities,
    (entity) => primaryEntitySurface(entity) !== null && entityBoundToPage(entity, pageUrl),
  );
  const entity = bound[0];
  if (bound.length !== 1 || entity === undefined) {
    return emptySurface;
  }
  const surface = primaryEntitySurface(entity);
  return surface === null ? emptySurface : { surface, pageEntities: [entity] };
};

const elixirPageSurface = (
  tree: TextTree,
  entities: ReadonlyArray<JsonObject>,
  pageUrl: string,
): PageSurface => {
  const surface = htmlPrimarySurface(tree);
  return surface === null
    ? jsonLdPageSurface(entities, pageUrl)
    : htmlPageSurface(surface, entities, pageUrl);
};

// A language with an optional region, such as `nl` or `pt-br`.
const languagePath = /^([a-z]{2,3})(?:-[a-z]{2})?$/;

const hyphenated = (value: string): string => Str.replaceAll(downcase(value), "_", "-");

/** The root, or the root of the language of the page, such as `/nl/` or `/pt-br/`. */
const isHomepage = (tree: TextTree, pageUrl: string): boolean => {
  const path = hyphenated(Str.slice(trimTrailingSlashes(parseUri(pageUrl).path ?? ""), 1));
  if (path === "") {
    return true;
  }
  const root = Arr.findFirst(tree.elements, (element) => element.tag === "html");
  const lang = root._tag === "Some" ? hyphenated(trim(getAttribute(root.value, "lang") ?? "")) : "";
  return path === lang || languagePath.exec(path)?.[1] === Str.split(lang, "-")[0];
};

/**
 * The page kind that the microdata of a homepage declares. An `article`
 * element or an `og:type` does not make a homepage an article or a product
 * page, and a list of products is no product page.
 */
const homepageSurface = (tree: TextTree): Surface | null => {
  const declared = Arr.flatMap(attributeValues(tree, "itemtype"), itemtypeSurface);
  const surface = oneSurface(declared);
  return surface === "product" && declared.length > 1 ? null : surface;
};

/** The page surface with the declared types of the entities that got a base type. */
const withShownTypes = (page: PageSurface, declared: ReadonlySet<JsonObject>): PageSurface => ({
  ...page,
  shownTypes: new Map(
    Arr.flatMap(page.pageEntities, (entity) =>
      declared.has(entity) ? [] : [...firstSubtypes(entity)],
    ),
  ),
});

/**
 * The surface from the JSON-LD entity of the page, then from the HTML. An
 * entity with a primary type comes before an entity with one of its subtypes.
 * A homepage without a matching entity is no article and no product page.
 */
const schemaFirstPageSurface = (
  tree: TextTree,
  entities: ReadonlyArray<JsonObject>,
  pageUrl: string,
): PageSurface => {
  const typed = Arr.map(entities, withBaseTypes);
  const surface = htmlPrimarySurface(tree);
  const candidates = [
    jsonLdPageSurface(entities, pageUrl),
    jsonLdPageSurface(typed, pageUrl),
    ...(surface === null
      ? []
      : [htmlPageSurface(surface, entities, pageUrl), htmlPageSurface(surface, typed, pageUrl)]),
  ];
  const described = Arr.findFirst(candidates, (candidate) => candidate.pageEntities.length > 0);
  if (described._tag === "Some") {
    return withShownTypes(described.value, new Set(entities));
  }
  return {
    surface: isHomepage(tree, pageUrl) ? homepageSurface(tree) : surface,
    pageEntities: [],
  };
};

/** `page_surface/3`. `tree` is the parsed page with the text summary of each element. */
export const pageSurface = (
  tree: TextTree,
  entities: ReadonlyArray<JsonObject>,
  pageUrl: string,
  rule: CheckerRules["pageSurface"] = "html_first",
): PageSurface => {
  switch (rule) {
    case "html_first":
      return elixirPageSurface(tree, entities, pageUrl);
    case "schema_first":
      return schemaFirstPageSurface(tree, entities, pageUrl);
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};
