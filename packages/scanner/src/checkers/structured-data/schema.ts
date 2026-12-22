/**
 * Checkpoints 2.1 to 2.6 of the structured data checker: JSON-LD presence,
 * Organization and WebSite schema, the primary page schema, entity linking
 * and schema validation.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { downcase, trim } from "../../elixir.ts";
import { parseUri } from "../../uri.ts";
import { pushReversed } from "../../stack.ts";
import { type Checkpoint, type CheckpointReference, reasonCode } from "../../checkpoint.ts";
import { flattenEntities, flattenSchemaEntities } from "../../html-metadata.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import {
  getTypes,
  hasProp,
  type JsonObject,
  objectSize,
  prop,
  uniq,
  usableText,
} from "./json-ld.ts";
import {
  entityLinking,
  jsonLdPresent,
  organizationSchema,
  primarySchema,
  schemaValidation,
} from "./definitions.ts";
import { isOrganizationType } from "./organization-types.ts";
import { type PageSurface, surfaceLabel, typesOf } from "./page-surface.ts";
import { limitList, limitText } from "../../site-values.ts";

const googleGuide: CheckpointReference = {
  title: "Google Structured Data Guide",
  url: "https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data",
};
const gettingStarted: CheckpointReference = {
  title: "Schema.org Getting Started",
  url: "https://schema.org/docs/gs.html",
};
const jsonLdSpec: CheckpointReference = {
  title: "W3C JSON-LD Specification",
  url: "https://www.w3.org/TR/json-ld11/",
};

/** `@required_props_by_type`. A `Map`, so a type such as `constructor` has no entry. */
const requiredPropsByType: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  ["Organization", ["name", "url"]],
  ["WebSite", ["name", "url"]],
  ["Article", ["headline"]],
  ["NewsArticle", ["headline"]],
  ["BlogPosting", ["headline"]],
  ["Product", ["name"]],
  ["SoftwareApplication", ["name"]],
  ["WebApplication", ["name"]],
  ["MobileApplication", ["name"]],
  ["LocalBusiness", ["name", "address"]],
  ["Service", ["name"]],
  ["FAQPage", ["mainEntity"]],
  ["QAPage", ["mainEntity"]],
  ["HowTo", ["name", "step"]],
  ["Course", ["name", "description"]],
  ["JobPosting", ["title", "description", "datePosted", "hiringOrganization"]],
  ["VideoObject", ["name"]],
  ["Event", ["name", "startDate"]],
  ["Recipe", ["name"]],
  ["BreadcrumbList", ["itemListElement"]],
]);

// ── 2.1 ─────────────────────────────────────────────────────────────────

const jsonLdWhy =
  "JSON-LD is the preferred format for structured data by Google and AI search engines. It tells AI systems exactly what your page is about using a standardized vocabulary.";

const jsonLdReferences: ReadonlyArray<CheckpointReference> = [
  gettingStarted,
  googleGuide,
  jsonLdSpec,
  {
    title: "Ahrefs: schema markup and AI citations (2026)",
    url: "https://ahrefs.com/blog/schema-ai-citations/",
  },
  {
    title: "searchVIU: what AI assistants actually parse (2025)",
    url: "https://www.searchviu.com/en/schema-markup-and-ai-in-2025-what-chatgpt-claude-perplexity-gemini-really-see/",
  },
];

/** Checkpoint 2.1 (`check_json_ld_present/2`). */
export const jsonLdPresentCheckpoint = (
  blocks: ReadonlyArray<JsonValue>,
  domain: string,
): Checkpoint => {
  const count = Arr.filter(blocks, (block) => flattenSchemaEntities([block]).length > 0).length;
  const base = {
    id: jsonLdPresent.id,
    name: jsonLdPresent.name,
    why: jsonLdWhy,
    references: jsonLdReferences,
  };
  if (count === 0) {
    return {
      ...base,
      status: "fail",
      score: 0,
      max_score: jsonLdPresent.points.max,
      reason_code: "json_ld_missing",
      observed: { json_ld_blocks: 0 },
      details: "No valid JSON-LD blocks with schema.org @context found.",
      recommendation:
        'Add at least one <script type="application/ld+json"> block with "@context": "https://schema.org" describing your organization or page content. This gives agents an unambiguous, machine-readable description of your page and makes it eligible for rich results in search.',
      code_example: `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Organization",
  "name": "Your Company",
  "url": "https://${domain}",
  "logo": "https://${domain}/logo.png"
}
</script>`,
    };
  }
  return {
    ...base,
    status: "pass",
    score: jsonLdPresent.points.max,
    max_score: jsonLdPresent.points.max,
    details: "Found %{count} valid JSON-LD block(s) with schema.org @context.",
    details_bindings: { count: String(count) },
    recommendation: null,
    code_example: null,
  };
};

// ── 2.2 ─────────────────────────────────────────────────────────────────

const organizationWhy =
  "Organization and WebSite schemas establish your brand identity in the knowledge graph. AI systems use these to attribute content, display rich results, and build entity relationships.";

const organizationReferences: ReadonlyArray<CheckpointReference> = [
  { title: "Schema.org Organization", url: "https://schema.org/Organization" },
  { title: "Schema.org WebSite", url: "https://schema.org/WebSite" },
  googleGuide,
];

const bonusKeys: ReadonlyArray<string> = ["logo", "sameAs", "contactPoint", "address"];

const joinedTypes = (entities: ReadonlyArray<JsonObject>): string =>
  Arr.join(limitList(uniq(Arr.flatMap(entities, getTypes)), "name"), ", ");

/** The identity types of checkpoint 2.2: only `Organization` and `WebSite` themselves. */
const isSplitIdentityType = (type: string): boolean =>
  type === "Organization" || type === "WebSite";

/**
 * Checkpoint 2.2 (`check_org_website_schema/2`). `isIdentityType` selects
 * the identity nodes; the merged checkpoint of `2027-01` also accepts the
 * subtypes of `Organization`.
 */
export const organizationCheckpoint = (
  entities: ReadonlyArray<JsonObject>,
  domain: string,
  isIdentityType: (type: string) => boolean = isSplitIdentityType,
): Checkpoint => {
  const found = Arr.filter(entities, (entity) => Arr.some(getTypes(entity), isIdentityType));
  const base = {
    id: organizationSchema.id,
    name: organizationSchema.name,
    why: organizationWhy,
    references: organizationReferences,
  };
  const codeExample = `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Organization",
  "name": "Your Company",
  "url": "https://${domain}",
  "logo": "https://${domain}/logo.png",
  "sameAs": [
    "https://twitter.com/yourcompany",
    "https://linkedin.com/company/yourcompany"
  ]
}
</script>`;
  if (found.length === 0) {
    return {
      ...base,
      status: "fail",
      score: 0,
      max_score: organizationSchema.points.max,
      reason_code: "organization_schema_missing",
      observed: {},
      details: "No Organization or WebSite schema type found in JSON-LD.",
      recommendation:
        'Add a JSON-LD block with @type "Organization" or "WebSite" including at least "name" and "url" properties.',
      code_example: codeExample,
    };
  }
  const withRequired = Arr.filter(
    found,
    (entity) => hasProp(entity, "name") && hasProp(entity, "url"),
  );
  if (withRequired.length === 0) {
    const types = joinedTypes(found);
    return {
      ...base,
      status: "partial",
      score: organizationSchema.points.missingProperties,
      max_score: organizationSchema.points.max,
      reason_code: "organization_schema_missing_properties",
      observed: { types, missing: ["name", "url"] },
      details: "Found %{types} but missing required properties (name, url).",
      details_bindings: { types },
      recommendation: 'Add "name" and "url" properties to your %{types} schema.',
      recommendation_bindings: { types },
      code_example: codeExample,
    };
  }
  const bonus = uniq(
    Arr.flatMap(withRequired, (entity) => Arr.filter(bonusKeys, (key) => hasProp(entity, key))),
  );
  const types = joinedTypes(withRequired);
  return {
    ...base,
    status: "pass",
    score: organizationSchema.points.max,
    max_score: organizationSchema.points.max,
    ...(bonus.length > 0
      ? {
          details:
            "Found %{types} with required properties (name, url). Bonus properties: %{bonus_props}.",
          details_bindings: { types, bonus_props: Arr.join(bonus, ", ") },
        }
      : {
          details: "Found %{types} with required properties (name, url).",
          details_bindings: { types },
        }),
    recommendation: null,
    code_example: null,
  };
};

// ── 2.3 ─────────────────────────────────────────────────────────────────

/** `usable_schema_value?/1`. */
// Each required property of a primary type is `name`, `headline` or
// `address`, so no input reaches this rule today, in Elixir either. It stays
// for a change of the required properties.
const usableSchemaValue = (value: JsonValue | undefined): boolean => {
  if (typeof value === "string") {
    return usableText(value);
  }
  if (isJsonArray(value)) {
    return value.length > 0;
  }
  if (isJsonObject(value)) {
    return objectSize(value) > 0;
  }
  return value !== undefined && value !== null;
};

const addressProperties: ReadonlyArray<string> = [
  "streetAddress",
  "addressLocality",
  "postalCode",
  "addressCountry",
];

/** `valid_address?/1`. */
const validAddress = (address: JsonValue | undefined): boolean => {
  if (typeof address === "string") {
    return usableText(address);
  }
  return (
    isJsonObject(address) &&
    Arr.contains(getTypes(address), "PostalAddress") &&
    Arr.some(addressProperties, (property) => usableText(prop(address, property)))
  );
};

/** `usable_schema_property?/2`. */
const usableSchemaProperty = (entity: JsonObject, property: string): boolean => {
  if (property === "name" || property === "headline") {
    return usableText(prop(entity, property));
  }
  if (property === "address") {
    return validAddress(prop(entity, "address"));
  }
  return usableSchemaValue(prop(entity, property));
};

/** `has_required_props?/2`. */
const hasRequiredProps = (entity: JsonObject, type: string): boolean => {
  const required = requiredPropsByType.get(type);
  return (
    required === undefined ||
    Arr.every(required, (property) => usableSchemaProperty(entity, property))
  );
};

/** `describe_missing_props/2`. */
const describeMissingProps = (
  entities: ReadonlyArray<JsonObject>,
  foundTypes: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  limitList(
    uniq(
      Arr.flatMap(entities, (entity) =>
        Arr.flatMap(
          Arr.filter(getTypes(entity), (type) => Arr.contains(foundTypes, type)),
          (type: string) => {
            const missing = Arr.filter(
              requiredPropsByType.get(type) ?? [],
              (property) => !usableSchemaProperty(entity, property),
            );
            return missing.length === 0 ? [] : [`${type} needs ${Arr.join(missing, ", ")}`];
          },
        ),
      ),
    ),
    "description",
  );

const primaryWhy =
  "A primary Article, Product, LocalBusiness, or Service entity gives agents a typed description of the page they are reading instead of forcing them to infer its subject from prose.";

const primaryReferences: ReadonlyArray<CheckpointReference> = [
  {
    title: "Google Search Gallery",
    url: "https://developers.google.com/search/docs/appearance/structured-data/search-gallery",
  },
  gettingStarted,
  googleGuide,
];

/** Checkpoint 2.3 (`check_high_value_types/1`). */
export const primarySchemaCheckpoint = (page: PageSurface): Checkpoint => {
  const base = {
    id: primarySchema.id,
    name: primarySchema.name,
    why: primaryWhy,
    references: primaryReferences,
  };
  if (page.surface === null) {
    return {
      ...base,
      status: "skip",
      score: 0,
      max_score: 0,
      details:
        "No editorial, product, local-business, or service page surface was established, so a primary content schema is not applicable.",
      recommendation: null,
      code_example: null,
    };
  }
  const required = typesOf(page.surface);
  const foundTypes = uniq(
    Arr.filter(Arr.flatMap(page.pageEntities, getTypes), (type) => Arr.contains(required, type)),
  );
  const validTypes = uniq(
    Arr.flatMap(page.pageEntities, (entity) =>
      Arr.filter(
        getTypes(entity),
        (type) => Arr.contains(required, type) && hasRequiredProps(entity, type),
      ),
    ),
  );
  if (validTypes.length > 0) {
    return {
      ...base,
      status: "pass",
      score: primarySchema.points.max,
      max_score: primarySchema.points.max,
      details: "Found high-value schema types with required properties: %{types}.",
      details_bindings: {
        types: Arr.join(limitList(foundTypes, "name"), ", "),
        validated_types: limitList(validTypes, "name"),
      },
      recommendation: null,
      code_example: null,
    };
  }
  const missingProps = Arr.join(describeMissingProps(page.pageEntities, foundTypes), "; ");
  const shownTypes = limitList(foundTypes, "name");
  const label = surfaceLabel(page.surface);
  const status = foundTypes.length === 0 ? "fail" : "partial";
  return {
    ...base,
    status,
    score: foundTypes.length === 0 ? 0 : primarySchema.points.incomplete,
    max_score: primarySchema.points.max,
    reason_code: reasonCode(
      status,
      foundTypes.length === 0 ? "high_value_schema_missing" : "high_value_schema_incomplete",
    ),
    observed: { surface: label, types: shownTypes },
    details:
      foundTypes.length === 0
        ? "This %{surface} page has no matching primary schema type."
        : "Found %{types} but missing required properties for full credit.",
    details_bindings: { surface: label, types: Arr.join(shownTypes, ", ") },
    recommendation:
      foundTypes.length === 0
        ? "Add a valid %{types} JSON-LD entity that describes this page's primary content."
        : "Ensure each schema type has its required properties: %{missing_props}.",
    recommendation_bindings: { types: Arr.join(required, " or "), missing_props: missingProps },
    code_example: null,
  };
};

// ── 2.4 ─────────────────────────────────────────────────────────────────

const linkingWhy =
  "Entity linking via @id creates a connected graph of your content. AI systems can follow these references to build deeper understanding of relationships between your pages, organization, and content.";

const linkingReferences: ReadonlyArray<CheckpointReference> = [
  jsonLdSpec,
  gettingStarted,
  googleGuide,
];

/**
 * `find_id_references/2`, summed over the entities. A map value with a
 * string `@id` is a reference and is not read further. A map in a list is
 * read as a map, so its own `@id` is not a reference. A list in a list is
 * not read. The walk uses its own stack.
 */
const countCrossReferences = (
  entities: ReadonlyArray<JsonObject>,
  ids: ReadonlySet<string>,
): number => {
  let count = 0;
  const stack: Array<JsonObject> = [...entities];
  while (stack.length > 0) {
    count += referencesInMap(stack.pop() ?? {}, ids, stack);
  }
  return count;
};

/** The references of one map. The maps to read further go on `stack`. */
const referencesInMap = (
  map: JsonObject,
  ids: ReadonlySet<string>,
  stack: Array<JsonObject>,
): number => {
  let count = 0;
  for (const key of Rec.keys(map)) {
    const value = prop(map, key);
    const reference = isJsonObject(value) ? prop(value, "@id") : undefined;
    if (key === "@id") {
      continue;
    }
    if (typeof reference === "string") {
      count += ids.has(reference) ? 1 : 0;
    } else if (isJsonObject(value)) {
      stack.push(value);
    } else if (isJsonArray(value)) {
      // A loop in place of a spread: a large list can exceed the argument limit of a call.
      Arr.forEach(Arr.filter(value, isJsonObject), (item) => {
        stack.push(item);
      });
    }
  }
  return count;
};

/** Checkpoint 2.4 (`check_entity_linking/3`). */
export const entityLinkingCheckpoint = (
  entities: ReadonlyArray<JsonObject>,
  blocks: ReadonlyArray<JsonValue>,
  domain: string,
): Checkpoint => {
  const base = {
    id: entityLinking.id,
    name: entityLinking.name,
    why: linkingWhy,
    references: linkingReferences,
  };
  if (blocks.length === 0) {
    return {
      ...base,
      status: "skip",
      score: 0,
      max_score: 0,
      details: "No JSON-LD present - entity linking requires JSON-LD first.",
      recommendation:
        "Add JSON-LD structured data first (see checkpoint 2.1), then use @id for entity linking.",
      code_example: null,
    };
  }
  const withId = Arr.filter(entities, (entity) => hasProp(entity, "@id"));
  const codeExample = `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://${domain}/#organization",
      "name": "Your Company",
      "url": "https://${domain}"
    },
    {
      "@type": "WebSite",
      "@id": "https://${domain}/#website",
      "name": "Your Site",
      "url": "https://${domain}",
      "publisher": { "@id": "https://${domain}/#organization" }
    }
  ]
}
</script>`;
  if (withId.length === 0) {
    return {
      ...base,
      status: "fail",
      score: 0,
      max_score: entityLinking.points.max,
      reason_code: "entity_ids_missing",
      observed: { id_count: 0 },
      details: "No JSON-LD entities use @id for entity linking.",
      recommendation:
        'Add @id properties to your JSON-LD entities (e.g. "@id": "https://%{domain}/#organization") to enable cross-referencing between entities.',
      recommendation_bindings: { domain },
      code_example: codeExample,
    };
  }
  const ids = new Set(
    Arr.flatMap(withId, (entity) => {
      const id = prop(entity, "@id");
      return typeof id === "string" ? [id] : [];
    }),
  );
  const crossReferences = countCrossReferences(entities, ids);
  if (crossReferences > 0) {
    return {
      ...base,
      status: "pass",
      score: entityLinking.points.max,
      max_score: entityLinking.points.max,
      details:
        "Found %{id_count} entity/entities with @id. %{cross_refs} cross-reference(s) detected between entities.",
      details_bindings: { id_count: String(withId.length), cross_refs: String(crossReferences) },
      recommendation: null,
      code_example: null,
    };
  }
  return {
    ...base,
    status: "partial",
    score: entityLinking.points.noCrossReferences,
    max_score: entityLinking.points.max,
    reason_code: "entity_cross_references_missing",
    observed: { id_count: withId.length, cross_references: 0 },
    details: "Found %{id_count} entity/entities with @id but no cross-references.",
    details_bindings: { id_count: String(withId.length) },
    recommendation:
      "Use @id values to cross-reference entities. For example, an Article can reference its author Organization via @id.",
    code_example: codeExample,
  };
};

// ── 2.6 ─────────────────────────────────────────────────────────────────

/**
 * `duplicate_types/1`: `Enum.uniq(types -- Enum.uniq(types))`. A type is in
 * the result when it occurs a second time, in the order of the second
 * occurrences.
 */
export const duplicateTypes = (block: JsonValue): ReadonlyArray<string> => {
  const seen = new Map<string, number>();
  const duplicates: Array<string> = [];
  for (const type of Arr.flatMap(flattenEntities([block]), getTypes)) {
    const count = (seen.get(type) ?? 0) + 1;
    seen.set(type, count);
    if (count === 2) {
      duplicates.push(type);
    }
  }
  return duplicates;
};

type PropertyFailure = (entity: JsonObject, property: string) => boolean;

/** A type and the required properties that fail for it. */
export type TypeFailure = readonly [string, ReadonlyArray<string>];

/** `required_property_check/2`: per type of the entity, the required properties that fail. */
const requiredPropertyCheck = (
  entity: JsonObject,
  failing: PropertyFailure,
): ReadonlyArray<TypeFailure> =>
  Arr.flatMap(getTypes(entity), (type) => {
    const failed = Arr.filter(requiredPropsByType.get(type) ?? [], (property) =>
      failing(entity, property),
    );
    const failure: TypeFailure = [type, failed];
    return failed.length === 0 ? [] : [failure];
  });

/** `empty_value?/1`. */
const emptyValue = (value: JsonValue | undefined): boolean =>
  value === null ||
  value === undefined ||
  value === "" ||
  (isJsonArray(value) && value.length === 0);

/**
 * `missing_required_properties/1`: per type of the entity, the properties
 * that checkpoint 2.6 expects but that the entity does not have.
 */
export const missingRequiredProperties = (entity: JsonObject): ReadonlyArray<TypeFailure> =>
  requiredPropertyCheck(entity, (item, property) => !hasProp(item, property));

/**
 * `empty_required_properties/1`: per type of the entity, the expected
 * properties that are present but empty (`null`, `""` or `[]`).
 */
export const emptyRequiredProperties = (entity: JsonObject): ReadonlyArray<TypeFailure> =>
  requiredPropertyCheck(
    entity,
    (item, property) => hasProp(item, property) && emptyValue(prop(item, property)),
  );

const validationIssues = (
  blocks: ReadonlyArray<JsonValue>,
  entities: ReadonlyArray<JsonObject>,
): ReadonlyArray<string> => [
  ...Arr.flatMap(blocks, (block) => {
    const duplicates = duplicateTypes(block);
    return duplicates.length === 0
      ? []
      : [`Duplicate @type in same block: ${Arr.join(duplicates, ", ")}`];
  }),
  ...Arr.flatMap(entities, (entity) =>
    Arr.map(
      missingRequiredProperties(entity),
      ([type, missing]) => `${type} missing required properties: ${Arr.join(missing, ", ")}`,
    ),
  ),
  ...Arr.flatMap(entities, (entity) =>
    Arr.map(
      emptyRequiredProperties(entity),
      ([type, empty]) => `${type} has empty required fields: ${Arr.join(empty, ", ")}`,
    ),
  ),
];

const validationWhy =
  "Invalid structured data is ignored by search engines and AI systems. Validation errors mean your markup effort provides zero benefit - properly structured data is essential.";

const validationReferences: ReadonlyArray<CheckpointReference> = [
  { title: "Schema.org Validator", url: "https://validator.schema.org/" },
  gettingStarted,
  googleGuide,
];

/** Checkpoint 2.6 (`check_schema_validation/2`). */
export const schemaValidationCheckpoint = (
  blocks: ReadonlyArray<JsonValue>,
  entities: ReadonlyArray<JsonObject>,
): Checkpoint => {
  const base = {
    id: schemaValidation.id,
    name: schemaValidation.name,
    why: validationWhy,
    references: validationReferences,
    code_example: null,
  };
  if (blocks.length === 0) {
    return {
      ...base,
      status: "skip",
      score: 0,
      max_score: 0,
      details: "No JSON-LD blocks to validate.",
      recommendation:
        "Add JSON-LD structured data first (see checkpoint 2.1), then ensure schemas pass validation.",
    };
  }
  const issues = Arr.map(validationIssues(blocks, entities), (issue) =>
    limitText(issue, "errorText"),
  );
  if (issues.length === 0) {
    return {
      ...base,
      status: "pass",
      score: schemaValidation.points.max,
      max_score: schemaValidation.points.max,
      details: "All JSON-LD blocks pass structural validation. No issues detected.",
      recommendation: null,
    };
  }
  if (issues.length <= schemaValidation.minorIssueLimit) {
    return {
      ...base,
      status: "partial",
      score: schemaValidation.points.minorIssues,
      max_score: schemaValidation.points.max,
      reason_code: "schema_validation_minor_issues",
      observed: { issues },
      details: "Minor validation issues: %{issues}.",
      details_bindings: { issues: Arr.join(issues, "; ") },
      recommendation:
        "Fix the structural issues in your JSON-LD to ensure maximum compatibility with AI systems.",
    };
  }
  const shown = issues.slice(0, schemaValidation.shownIssues);
  return {
    ...base,
    status: "fail",
    score: 0,
    max_score: schemaValidation.points.max,
    reason_code: "schema_validation_issues",
    observed: { issues: shown, issue_count: issues.length },
    details: "Multiple validation issues: %{issues}.",
    details_bindings: { issues: Arr.join(shown, "; ") },
    recommendation:
      "Review and fix your JSON-LD structured data. Ensure each entity has the required properties for its @type and no empty required fields.",
  };
};

// ── ia.site-identity-schema (2027-01) ────────────────────────────────────

/** The id and the points of the merged site identity checkpoint of `2027-01`. */
export const siteIdentity = { id: "ia.site-identity-schema", maxScore: 2 } as const;

/**
 * `ia.site-identity-schema`, the merge of 2.1 and 2.2 under `2027-01`. One
 * fact moves it: pass for valid schema.org JSON-LD with an `Organization` or
 * `WebSite` node that has `name` and `url`, partial (half the share) for
 * valid JSON-LD without that node, fail for no valid JSON-LD. It reuses the
 * evidence and the texts of 2.1 and 2.2.
 */
export const siteIdentityCheckpoint = (
  blocks: ReadonlyArray<JsonValue>,
  entities: ReadonlyArray<JsonObject>,
  domain: string,
  pageUrl: string,
): Checkpoint => {
  const jsonLd = jsonLdPresentCheckpoint(blocks, domain);
  const nodes = Arr.filter(nestedNodes(entities), (node) =>
    Arr.some(getTypes(node), isSiteIdentityType),
  );
  const identity = organizationCheckpoint(nodes, domain, isSiteIdentityType);
  const base = {
    id: siteIdentity.id,
    name: "Site identity in JSON-LD",
    max_score: siteIdentity.maxScore,
    why: identity.why ?? null,
    references: identity.references ?? null,
  };
  if (jsonLd.status === "fail") {
    return { ...jsonLd, ...base, score: 0 };
  }
  if (identity.status === "pass" && hasOwnIdentity(nodes, domain, pageUrl)) {
    return { ...identity, ...base, score: siteIdentity.maxScore };
  }
  return identity.status === "pass"
    ? {
        ...identity,
        ...base,
        status: "partial",
        score: siteIdentity.maxScore / 2,
        reason_code: "site_identity_other_origin",
        details: "The Organization or WebSite node names a url that is not on this site.",
        details_bindings: null,
        recommendation: "Give the Organization or WebSite node the url of this site.",
      }
    : {
        ...withMissingProperty(identity, entities),
        ...base,
        status: "partial",
        score: siteIdentity.maxScore / 2,
      };
};

/** The texts for a node that lacks one of the two required properties. */
const missingPropertyTexts = {
  name: {
    details: "Found %{types} but the required property name is missing.",
    recommendation: 'Add the "name" property to your %{types} schema.',
  },
  url: {
    details: "Found %{types} but the required property url is missing.",
    recommendation: 'Add the "url" property to your %{types} schema.',
  },
} as const;

/**
 * The partial of 2.2 with the property that is missing. 2.2 always names both.
 * It keeps that text when no node has one of the two, or when one node lacks
 * `name` and another node lacks `url`.
 */
const withMissingProperty = (
  identity: Checkpoint,
  entities: ReadonlyArray<JsonObject>,
): Checkpoint => {
  const nodes = Arr.filter(entities, (entity) =>
    Arr.some(getTypes(entity), (type) => type === "Organization" || type === "WebSite"),
  );
  const named = Arr.some(nodes, (node) => hasProp(node, "name"));
  const linked = Arr.some(nodes, (node) => hasProp(node, "url"));
  if (identity.reason_code !== "organization_schema_missing_properties" || named === linked) {
    return identity;
  }
  const missing = named ? "url" : "name";
  return { ...identity, ...missingPropertyTexts[missing] };
};

const withoutWww = (host: string): string =>
  Str.startsWith(host, "www.") ? Str.slice(host, 4) : host;

/** `WebSite`, `Organization`, or a schema.org subtype of `Organization`. */
const isSiteIdentityType = (type: string): boolean =>
  type === "WebSite" || isOrganizationType(type);

/**
 * Each entity and each object in its property values, at any depth, in
 * document order. A publisher or a brand node inside a page node is then an
 * identity node too.
 */
const nestedNodes = (entities: ReadonlyArray<JsonObject>): ReadonlyArray<JsonObject> => {
  const nodes: Array<JsonObject> = [];
  const stack: Array<JsonValue> = [];
  pushReversed(stack, entities);
  while (stack.length > 0) {
    const value = stack.pop();
    if (isJsonArray(value)) {
      pushReversed(stack, value);
    } else if (isJsonObject(value)) {
      nodes.push(value);
      pushReversed(stack, Rec.values(value));
    }
  }
  return nodes;
};

/**
 * The host of a `url` value. A path that starts with "/" is on the host of the
 * page. Another relative value, such as a placeholder "x", has no host.
 */
const urlHost = (url: JsonValue | undefined, pageUrl: string): string | undefined => {
  if (typeof url !== "string") {
    return undefined;
  }
  const value = trim(url);
  const host = parseUri(value).host;
  return host === undefined && Str.startsWith(value, "/") ? parseUri(pageUrl).host : host;
};

/**
 * An identity node with a `name` and a `url` on the host of the site (a
 * leading `www.` aside): the identity belongs to the site, not to a
 * placeholder or another origin.
 */
const hasOwnIdentity = (
  nodes: ReadonlyArray<JsonObject>,
  domain: string,
  pageUrl: string,
): boolean =>
  Arr.some(nodes, (entity) => {
    const host = urlHost(prop(entity, "url"), pageUrl);
    return (
      Arr.some(getTypes(entity), isSiteIdentityType) &&
      hasProp(entity, "name") &&
      host !== undefined &&
      withoutWww(downcase(host)) === withoutWww(downcase(domain))
    );
  });
