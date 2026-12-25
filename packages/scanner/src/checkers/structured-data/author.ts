/** Checkpoint 2.8: author attribution. Port of `check_author_attribution/4`. */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type { CheckerRules } from "../../checker-rules.ts";
import type { Checkpoint, CheckpointReference } from "../../checkpoint.ts";
import { downcase, trim } from "../../elixir.ts";
import { isSchemaContext, keepsSchemaTerms } from "../../html-metadata.ts";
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
import { isOrganizationType } from "./organization-types.ts";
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

const isAuthorType = (type: string): boolean => type === "Person" || isOrganizationType(type);

/** An `@id` as an absolute URL. A blank node or a broken URL stays as it is. */
const absoluteId = (id: string, pageUrl: string): string =>
  Str.startsWith(id, "_:") ? id : (URL.parse(id, pageUrl)?.href ?? id);

const idOf = (node: JsonObject, pageUrl: string): string | undefined => {
  const id = prop(node, "@id");
  return typeof id === "string" && trim(id) !== "" ? absoluteId(trim(id), pageUrl) : undefined;
};

const isAuthorTerm = (term: string): boolean =>
  term === "name" || term === "author" || isAuthorType(term);

/**
 * The own context of a node keeps the meaning of the author types, `name` and
 * `author`. The nodes inside it take over its context.
 */
const keepsAuthorTerms = (node: JsonObject): boolean => {
  const context = prop(node, "@context");
  return context === undefined || keepsSchemaTerms(context, isAuthorTerm);
};

const valuesOf = (value: JsonValue | undefined): ReadonlyArray<JsonValue> => {
  if (value === undefined) {
    return [];
  }
  return isJsonArray(value) ? value : [value];
};

/** What the nodes with one `@id` say together: an author type, a name, and the authors. */
interface NodeFacts {
  readonly typed: boolean;
  readonly named: boolean;
  readonly authors: ReadonlyArray<JsonValue>;
}

const noFacts: NodeFacts = { typed: false, named: false, authors: [] };

const factsOf = (node: JsonObject): NodeFacts => ({
  typed: Arr.some(getTypes(node), isAuthorType),
  named: usableText(prop(node, "name")),
  authors: valuesOf(prop(node, "author")),
});

/** The values directly inside a list or a node, without the context definitions. */
const innerValues = (value: JsonValue): ReadonlyArray<JsonValue> => {
  if (isJsonArray(value)) {
    return value;
  }
  return isJsonObject(value) && keepsAuthorTerms(value)
    ? Arr.flatMap(Rec.toEntries(value), ([key, item]) => (key === "@context" ? [] : [item]))
    : [];
};

/** The nodes with an `@id`, also a node inside another one, grouped by `@id`. */
const nodesById = (
  entities: ReadonlyArray<JsonObject>,
  pageUrl: string,
): ReadonlyMap<string, ReadonlyArray<JsonObject>> => {
  const groups = new Map<string, Array<JsonObject>>();
  const stack: Array<JsonValue> = [...entities];
  for (let value = stack.pop(); value !== undefined; value = stack.pop()) {
    const node = isJsonObject(value) && keepsAuthorTerms(value) ? value : undefined;
    const id = node === undefined ? undefined : idOf(node, pageUrl);
    if (node !== undefined && id !== undefined) {
      const group = groups.get(id);
      if (group === undefined) {
        groups.set(id, [node]);
      } else {
        group.push(node);
      }
    }
    pushReversed(stack, innerValues(value));
  }
  return groups;
};

/** The facts of the nodes with one `@id`: JSON-LD 1.1 merges them into one node. */
const mergedFacts = (nodes: ReadonlyArray<JsonObject>): NodeFacts => {
  const facts = Arr.map(nodes, factsOf);
  return {
    typed: Arr.some(facts, (fact) => fact.typed),
    named: Arr.some(facts, (fact) => fact.named),
    authors: Arr.flatMap(facts, (fact) => fact.authors),
  };
};

/**
 * 2.8 under `document`: an editorial node has an author with a type and a
 * name. One node can give the type of the author and another one the name.
 */
const hasMergedAuthor = (
  pageEntities: ReadonlyArray<JsonObject>,
  entities: ReadonlyArray<JsonObject>,
  pageUrl: string,
): boolean => {
  const merged = new Map(
    Arr.map([...nodesById(entities, pageUrl)], ([id, nodes]) => [id, mergedFacts(nodes)] as const),
  );
  const factsById = (id: string | undefined): NodeFacts => merged.get(id ?? "") ?? noFacts;
  const isAuthor = (value: JsonValue): boolean => {
    if (!isJsonObject(value) || !keepsAuthorTerms(value)) {
      return false;
    }
    const own = factsOf(value);
    const known = factsById(idOf(value, pageUrl));
    return (own.typed || known.typed) && (own.named || known.named);
  };
  const editorial = Arr.filter(
    pageEntities,
    (entity) =>
      keepsAuthorTerms(entity) &&
      Arr.some(getTypes(entity), (type) => Arr.contains(editorialTypes, type)),
  );
  // Many nodes can have one `@id`, so the check reads the authors of each `@id` one time.
  const ids = new Set(Arr.map(editorial, (entity) => idOf(entity, pageUrl)));
  return (
    Arr.some(editorial, (entity) => Arr.some(valuesOf(prop(entity, "author")), isAuthor)) ||
    Arr.some([...ids], (id) => Arr.some(factsById(id).authors, isAuthor))
  );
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
