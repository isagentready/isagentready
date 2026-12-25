/** Checkpoint 2.8: author attribution. Port of `check_author_attribution/4`. */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type { CheckerRules } from "../../checker-rules.ts";
import type { Checkpoint, CheckpointReference } from "../../checkpoint.ts";
import { downcase, trim } from "../../elixir.ts";
import { isSchemaContext } from "../../html-metadata.ts";
import type { HtmlElement } from "../../html/parser.ts";
import { attribute } from "../../html/query.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { asciiSpace } from "../../regex.ts";
import { pushReversed } from "../../stack.ts";
import { parseUri } from "../../uri.ts";
import {
  canonicalKey,
  getTypes,
  type JsonObject,
  objectSize,
  prop,
  usableText,
} from "./json-ld.ts";
import { authorAttribution } from "./definitions.ts";
import { type PageSurface, typesOf } from "./page-surface.ts";
import type { TextTree } from "./text-tree.ts";

/**
 * `resolve_ref/2` for many references: the first entity whose `@id` equals
 * the reference (`Map.get(entity, "@id") == id`). One index replaces a scan
 * of all entities per reference, so a page with many author references
 * stays linear.
 */
const makeResolver = (
  entities: ReadonlyArray<JsonObject>,
): ((reference: JsonObject) => JsonObject) => {
  let index: Map<string, JsonObject> | undefined;
  return (reference) => {
    const id = prop(reference, "@id");
    if (id === undefined || objectSize(reference) !== 1) {
      return reference;
    }
    if (index === undefined) {
      const built = new Map<string, JsonObject>();
      for (const entity of entities) {
        // `Map.get/2` gives `nil` for an absent key, the same value as a JSON null.
        const key = canonicalKey(prop(entity, "@id") ?? null);
        if (!built.has(key)) {
          built.set(key, entity);
        }
      }
      index = built;
    }
    return index.get(canonicalKey(id)) ?? reference;
  };
};

const isAuthorType = (type: string): boolean => type === "Person" || type === "Organization";

/** An `@id` as an absolute URL. A blank node or a broken URL stays as it is. */
const absoluteId = (id: string, pageUrl: string): string => URL.parse(id, pageUrl)?.href ?? id;

const idOf = (node: JsonObject, pageUrl: string): string | undefined => {
  const id = prop(node, "@id");
  return typeof id === "string" && trim(id) !== "" ? absoluteId(trim(id), pageUrl) : undefined;
};

/** Whether a node has an author type, and whether it has a name. */
interface AuthorFacts {
  readonly typed: boolean;
  readonly named: boolean;
}

const noFacts: AuthorFacts = { typed: false, named: false };

const withFactsOf = (known: AuthorFacts, node: JsonObject): AuthorFacts => ({
  typed: known.typed || Arr.some(getTypes(node), isAuthorType),
  named: known.named || usableText(prop(node, "name")),
});

/** The values directly inside a list or a node, without the context definitions. */
const innerValues = (value: JsonValue): ReadonlyArray<JsonValue> => {
  if (isJsonArray(value)) {
    return value;
  }
  return isJsonObject(value) && validLocalContext(value)
    ? Arr.flatMap(Rec.toEntries(value), ([key, item]) => (key === "@context" ? [] : [item]))
    : [];
};

/**
 * The facts of each `@id` of the page. JSON-LD 1.1 merges the nodes with one
 * `@id`, also a node inside another one: one node can give the type and
 * another one the name.
 */
const mergedAuthors = (
  entities: ReadonlyArray<JsonObject>,
  pageUrl: string,
): ReadonlyMap<string, AuthorFacts> => {
  const merged = new Map<string, AuthorFacts>();
  const stack: Array<JsonValue> = [...entities];
  for (let value = stack.pop(); value !== undefined; value = stack.pop()) {
    const id = isJsonObject(value) && validLocalContext(value) ? idOf(value, pageUrl) : undefined;
    if (id !== undefined && isJsonObject(value)) {
      merged.set(id, withFactsOf(merged.get(id) ?? noFacts, value));
    }
    pushReversed(stack, innerValues(value));
  }
  return merged;
};

/** 2.8 under `document`: an editorial node has an author with a type and a name. */
const hasMergedAuthor = (
  pageEntities: ReadonlyArray<JsonObject>,
  entities: ReadonlyArray<JsonObject>,
  pageUrl: string,
): boolean => {
  const merged = mergedAuthors(entities, pageUrl);
  const isAuthor = (value: JsonValue): boolean => {
    if (!isJsonObject(value) || !validLocalContext(value)) {
      return false;
    }
    const facts = withFactsOf(merged.get(idOf(value, pageUrl) ?? "") ?? noFacts, value);
    return facts.typed && facts.named;
  };
  return Arr.some(pageEntities, (entity) => {
    const author = prop(entity, "author") ?? null;
    return (
      Arr.some(getTypes(entity), (type) => Arr.contains(editorialTypes, type)) &&
      Arr.some(isJsonArray(author) ? author : [author], isAuthor)
    );
  });
};

/** `valid_local_context?/1`. */
const validLocalContext = (entity: JsonObject): boolean =>
  !Rec.has(entity, "@context") || isSchemaContext(prop(entity, "@context"));

const editorialTypes = typesOf("editorial");

/** `has_author_in_schema?/2`. */
const hasAuthorInSchema = (
  pageEntities: ReadonlyArray<JsonObject>,
  entities: ReadonlyArray<JsonObject>,
): boolean => {
  const resolve = makeResolver(entities);
  // Many references can name one author, so the check reads each author one time.
  const rejected = new Set<JsonObject>();
  const validAuthor = (value: JsonValue): boolean => {
    if (!isJsonObject(value)) {
      return false;
    }
    const author = resolve(value);
    if (rejected.has(author)) {
      return false;
    }
    const types = getTypes(author);
    const valid =
      validLocalContext(author) &&
      (Arr.contains(types, "Person") || Arr.contains(types, "Organization")) &&
      usableText(prop(author, "name"));
    if (!valid) {
      rejected.add(author);
    }
    return valid;
  };
  return Arr.some(pageEntities, (entity) => {
    if (!Arr.some(getTypes(entity), (type) => Arr.contains(editorialTypes, type))) {
      return false;
    }
    const author = prop(entity, "author");
    if (isJsonObject(author)) {
      return validAuthor(author);
    }
    return isJsonArray(author) && Arr.some(author, validAuthor);
  });
};

const authorInSchema = (
  pageEntities: ReadonlyArray<JsonObject>,
  entities: ReadonlyArray<JsonObject>,
  pageUrl: string,
  rule: CheckerRules["pageMetadata"],
): boolean => {
  switch (rule) {
    case "patterns":
      return hasAuthorInSchema(pageEntities, entities);
    case "document":
      return hasMergedAuthor(pageEntities, entities, pageUrl);
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/** The private `attribute/2` of the checker: the first value, trimmed, or `""`. */
const attributeText = (element: HtmlElement, name: string): string => {
  const value = attribute(element, name)[0];
  return value === undefined ? "" : trim(value);
};

/** `usable_meta_author?/1`. */
const usableMetaAuthor = (tree: TextTree): boolean =>
  Arr.some(
    Arr.filter(tree.elements, (element) => element.tag === "meta"),
    (meta) =>
      downcase(attributeText(meta, "name")) === "author" &&
      usableText(attributeText(meta, "content")),
  );

/** `usable_author_href?/1`. */
const usableAuthorHref = (value: string): boolean => {
  const uri = parseUri(trim(value));
  if (uri.scheme === "http" || uri.scheme === "https") {
    return usableText(uri.host);
  }
  return (
    uri.scheme === undefined &&
    uri.host === undefined &&
    uri.path !== undefined &&
    Str.startsWith(uri.path, "/") &&
    usableText(Str.slice(uri.path, 1))
  );
};

// `String.split(value, ~r/\s+/, trim: true)` without the `u` flag.
const relSeparator = new RegExp(`${asciiSpace}+`);

/** `usable_rel_author?/1`. */
const usableRelAuthor = (tree: TextTree): boolean =>
  Arr.some(
    Arr.filter(tree.elements, (element) => element.tag === "a" || element.tag === "link"),
    (node) =>
      Arr.contains(Str.split(downcase(attributeText(node, "rel")), relSeparator), "author") &&
      usableAuthorHref(attributeText(node, "href")),
  );

const why =
  "Author attribution gives agents and search engines a clear, machine-readable signal of who stands behind the content and links it to a known entity. This supports trust and provenance (E-E-A-T) and lets systems attribute the content to its author.";

const references: ReadonlyArray<CheckpointReference> = [
  { title: "Schema.org Person", url: "https://schema.org/Person" },
  { title: "Schema.org author property", url: "https://schema.org/author" },
  {
    title: "Google E-E-A-T guidelines",
    url: "https://developers.google.com/search/docs/fundamentals/creating-helpful-content",
  },
];

/** Checkpoint 2.8 (`check_author_attribution/4`). */
export const authorCheckpoint = (
  entities: ReadonlyArray<JsonObject>,
  page: PageSurface,
  tree: TextTree,
  domain: string,
  pageUrl = "",
  rule: CheckerRules["pageMetadata"] = "patterns",
): Checkpoint => {
  const base = { id: authorAttribution.id, name: authorAttribution.name, why, references };
  const codeExample = `<!-- Option 1: JSON-LD author in Article (preferred) -->
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "Your Article Title",
  "author": {
    "@type": "Person",
    "name": "Jane Smith",
    "url": "https://${domain}/team/jane-smith"
  }
}
</script>

<!-- Option 2: Meta tag -->
<meta name="author" content="Jane Smith">

<!-- Option 3: Linked author -->
<a rel="author" href="https://${domain}/team/jane-smith">Jane Smith</a>`;
  if (page.surface !== "editorial") {
    return {
      ...base,
      status: "skip",
      score: 0,
      max_score: 0,
      details: "Author attribution is evaluated only for editorial pages.",
      recommendation: null,
      code_example: null,
    };
  }
  if (authorInSchema(page.pageEntities, entities, pageUrl, rule)) {
    return {
      ...base,
      status: "pass",
      score: authorAttribution.points.max,
      max_score: authorAttribution.points.max,
      details:
        "Author attribution found in structured data (Person/Organization with name). This is the strongest machine-readable E-E-A-T and provenance signal.",
      recommendation: null,
      code_example: null,
    };
  }
  if (usableMetaAuthor(tree)) {
    return {
      ...base,
      status: "partial",
      score: authorAttribution.points.metaOnly,
      max_score: authorAttribution.points.max,
      reason_code: "author_meta_only",
      observed: { source: "meta" },
      details:
        "Author meta tag found. For stronger E-E-A-T signals, also add author information to your JSON-LD structured data.",
      recommendation:
        'Upgrade to JSON-LD author attribution by adding an "author" property with @type "Person" to your Article or BlogPosting schema. Structured authorship connects your content to a known entity and is parsed more reliably than meta tags.',
      code_example: codeExample,
    };
  }
  if (usableRelAuthor(tree)) {
    return {
      ...base,
      status: "partial",
      score: authorAttribution.points.relOnly,
      max_score: authorAttribution.points.max,
      reason_code: "author_rel_only",
      observed: { source: "rel" },
      details:
        'Author link (rel="author") found. For stronger E-E-A-T signals, add structured data with Person schema.',
      recommendation:
        'Add JSON-LD author attribution with @type "Person" including name and url. Structured data is parsed more reliably by agents and search engines than link-based attribution.',
      code_example: codeExample,
    };
  }
  return {
    ...base,
    status: "fail",
    score: 0,
    max_score: authorAttribution.points.max,
    reason_code: "author_missing",
    observed: {},
    details:
      "No author attribution found. Agents and search engines cannot tell who stands behind this content or link it to a known author entity.",
    recommendation:
      'Add author information using JSON-LD (preferred), <meta name="author">, or <a rel="author">. Clear authorship is a trust and provenance signal for agents and search engines.',
    code_example: codeExample,
  };
};
