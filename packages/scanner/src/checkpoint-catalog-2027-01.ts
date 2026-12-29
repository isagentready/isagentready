/**
 * The public checkpoint catalog of methodology `2027-01`.
 *
 * The catalog of the Elixir versions (`checkpoint-catalog.ts`) stays as it
 * is: its documents and its tests follow the Elixir data files. This module
 * builds the definitions, the spec document, the scoring document and the
 * changelog entry of `2027-01` from those definitions and the version data
 * of `methodology-2027-01.ts`. A new checkpoint takes its data from one source
 * checkpoint. Its name, its ids and the texts in `texts-2027-01.ts` are its own.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import {
  arPractices,
  arSpecVersion,
  CatalogLookupFailed,
  catalogVersions,
  type ChangelogEntry,
  changelog,
  type CheckpointCatalog,
  matchesOptions,
} from "./checkpoint-catalog.ts";
import { type Definition, rescanCommand } from "./checkpoint-catalog/definition.ts";
import { type ScoringDocument, specDocument } from "./checkpoint-catalog/methodology-document.ts";
import { type OwnTexts, texts202701 } from "./checkpoint-catalog/texts-2027-01.ts";
import type { CheckpointRole, VersionCheckpoint } from "./headline-scoring.ts";
import { methodology202701, retired202701, version202701 } from "./methodology-2027-01.ts";
import { isHeadlineVersion } from "./version-generation.ts";

/** The version note of `2027-01`. */
export const changelog202701: ChangelogEntry = {
  version: methodology202701,
  date: "2027-01-01",
  summary:
    "Four headline categories (Access and discovery, Readable content, Interaction, Agent interfaces), an access gate, five grade bands, and security headers in a hygiene panel. Three merges and six retirements. A timeout of a probe is not measured. In API v1 and report contract 3.2, the grade of a purpose profile now uses the five grade bands, as report contract 4.0 does. It can be one letter lower than before for the same score. API v1 also shows that a check of an API or an MCP server does not apply to a site without one, as report contract 4.0 does. That check is no longer in the issue list. Correction of 2026-12-23: the scanner reads robots.txt, sitemaps, structured data, forms, images and API descriptions, among others, more accurately. A consent or login page before the site gets no score. The score of a site can change, although the site and this version stay the same. The Markdown and prompt exports of a 2027-01 scan now read report contract 4.0. The Markdown headings, issue headings, and prompt checkpoint IDs changed from contract 3.2 (numeric IDs became stable ia.* IDs), so clients that parse them must update. Scans of older methodologies keep their previous text.",
  introduced: [
    "ia.site-identity-schema",
    "ia.semantic-structure",
    "ia.agent-auth-metadata",
    "ia.ai-training-token",
  ],
  revised: [
    "ia.robots-txt",
    "ia.ai-crawler-directives",
    "ia.xml-sitemap",
    "ia.meta-robots",
    "ia.bot-accessibility",
    "ia.soft-404",
    "ia.trust-pages",
    "ia.openapi",
    "ia.openapi-quality",
    "ia.openapi-live",
    "ia.interactive-surface-coverage",
    "ia.mcp-server-card",
    "ia.mcp-live",
    "ia.agent-task-access",
    "ia.auto-submit-risk",
    "ia.webmcp-declarative",
    "ia.mcp-discovery",
    "ia.ap2",
    "ia.high-value-schema",
    "ia.entity-linking",
    "ia.schema-validation",
    "ia.faq-schema",
    "ia.image-alt",
    "ia.lang-attribute",
    "ia.form-autocomplete",
    "ia.button-names",
    "ia.document-title",
    "ia.aria-hidden",
    "ia.widget-state",
    "ia.api-errors",
    "ia.author-attribution",
    "ia.tool-definition-security",
    "ia.training-crawler-blocking",
    "ia.tdmrep",
    "ia.ai-txt",
  ],
  retired: [
    "ia.agents-md",
    "ia.agent-content-contracts",
    "ia.agents-json",
    "ia.common-crawl-presence",
    "ia.web-bot-auth",
    "ia.json-ld",
    "ia.organization-schema",
    "ia.semantic-html",
    "ia.landmarks-aria",
    "ia.oauth-discovery",
    "ia.oauth-protected-resource",
    "ia.agent-auth-readiness",
  ],
  i18n: {
    nl: {
      summary:
        "Vier hoofdcategorieën (Toegang en vindbaarheid, Leesbare inhoud, Interactie, Agentinterfaces), een toegangspoort, vijf cijferbanden en beveiligingsheaders in een hygiënepaneel. Drie samenvoegingen en zes beëindigingen. Een time-out van een probe is niet gemeten. In API v1 en rapportcontract 3.2 gebruikt het cijfer van een doelprofiel nu de vijf cijferbanden, net als rapportcontract 4.0. Het kan bij dezelfde score één letter lager zijn dan eerst. API v1 toont ook dat een controle van een API of een MCP-server niet van toepassing is op een site zonder API of MCP-server, net als rapportcontract 4.0. Die controle staat niet meer in de lijst met issues. Correctie van 2026-12-23: de scanner leest onder andere robots.txt, sitemaps, gestructureerde data, formulieren, afbeeldingen en API-beschrijvingen nauwkeuriger. Een toestemmings- of inlogpagina vóór de site krijgt geen score. De score van een site kan veranderen, terwijl de site en deze versie gelijk blijven. De Markdown- en promptexport van een 2027-01-scan lezen nu rapportcontract 4.0. De koppen van de Markdown, de issuekoppen en de checkpoint-IDs in de prompt zijn veranderd ten opzichte van contract 3.2 (numerieke IDs zijn stabiele ia.*-IDs geworden), dus clients die deze uitlezen moeten meegaan. Scans van oudere methodologieën behouden hun eerdere tekst.",
    },
  },
};

/** The source checkpoint of the data of a new checkpoint. */
const sources: ReadonlyMap<string, string> = new Map([
  ["ia.site-identity-schema", "2.2"],
  ["ia.semantic-structure", "3.3"],
  ["ia.agent-auth-metadata", "5.13"],
  ["te.7", "te.2"],
]);

const names: ReadonlyMap<string, readonly [string, string]> = new Map([
  ["ia.site-identity-schema", ["Site identity in JSON-LD", "Site-identiteit in JSON-LD"]],
  [
    "ia.semantic-structure",
    ["Semantic structure and landmarks", "Semantische structuur en landmarks"],
  ],
  ["ia.agent-auth-metadata", ["Agent auth metadata", "Auth-metadata voor agents"]],
  ["te.7", ["Shared AI training token", "Gedeeld AI-trainingstoken"]],
]);

/** The coarse score role of the published definition schema. */
const coarseRole = (role: CheckpointRole): "core" | "bonus" | "informational" =>
  role === "headline" || role === "gate" ? "core" : role === "bonus" ? "bonus" : "informational";

const revisedIds = new Set(changelog202701.revised);

const detailPrefix = (definition: Definition): string =>
  Str.slice(definition.detail_url, 0, definition.detail_url.length - definition.id.length);

const applicabilityOf = (rule: VersionCheckpoint): Definition["applicability"] =>
  rule.requires.length === 0
    ? { mode: "always", surfaces: ["website"], condition: null }
    : {
        mode: "detected_surface",
        surfaces: Arr.dedupe(Arr.flatten(rule.requires)),
        condition: null,
      };

const lifecycleOf = (
  source: Definition,
  isNew: boolean,
  stableId: string,
): Definition["lifecycle"] => ({
  introduced: isNew ? methodology202701 : source.lifecycle.introduced,
  revised: revisedIds.has(stableId)
    ? [...source.lifecycle.revised, methodology202701]
    : source.lifecycle.revised,
  retired: null,
  replaced_by: null,
});

/** The source with the names, the texts and the links of the checkpoint itself. */
export const withOwnTexts = <Source extends Definition>(
  source: Source,
  rule: VersionCheckpoint,
): Source => {
  const { fix, verify, nl, ...texts }: OwnTexts = texts202701.get(rule.stableId) ?? {};
  const [name, nameNl] = names.get(rule.id) ?? [source.name, source.i18n.nl.name];
  return {
    ...source,
    ...texts,
    name,
    fix: { ...source.fix, ...fix, skill: { ...source.fix.skill, anchor: rule.stableId } },
    verify: { ...source.verify, ...verify, rescan: rescanCommand(rule.stableId) },
    i18n: { nl: { ...source.i18n.nl, ...nl, name: nameNl } },
  };
};

/** The definition of one checkpoint of `2027-01`, or `null` when the catalog has no source. */
const definitionOf = (base: CheckpointCatalog, rule: VersionCheckpoint): Definition | null => {
  const sourceId = sources.get(rule.id) ?? rule.legacyIds[0] ?? rule.id;
  const source = base.definition(sourceId, "2026-10-30");
  if (source === null) {
    return null;
  }
  return {
    ...withOwnTexts(source, rule),
    id: rule.stableId,
    legacy_id: rule.id,
    category: rule.evidence,
    score_role: coarseRole(rule.role),
    scope: rule.scope,
    applicability: applicabilityOf(rule),
    methodology_version: methodology202701,
    detail_url: `${detailPrefix(source)}${rule.stableId}`,
    lifecycle: lifecycleOf(source, names.has(rule.id), rule.stableId),
  };
};

/** The definitions of `2027-01`, in report order. Retired ids follow with `includeRetired`. */
export const definitions202701 = (
  base: CheckpointCatalog,
  includeRetired = false,
): ReadonlyArray<Definition> => {
  const active = Arr.flatMap(version202701.checkpoints, (rule) => {
    const definition = definitionOf(base, rule);
    return definition === null ? [] : [definition];
  });
  if (!includeRetired) {
    return active;
  }
  const retired = Arr.flatMap([...retired202701], ([legacyId, replacement]) => {
    const source = base.definition(legacyId, "2026-10-30");
    return source === null || replacement === source.id
      ? []
      : [
          {
            ...source,
            methodology_version: methodology202701,
            lifecycle: {
              ...source.lifecycle,
              retired: methodology202701,
              replaced_by: replacement,
            },
          },
        ];
  });
  return [...active, ...retired];
};

/** The role of each checkpoint of `2027-01`, for the scoring document. */
const roleText: Readonly<Record<CheckpointRole, string>> = {
  gate: "Access gate: a fail makes the scan not measurable, with no score and no grade.",
  headline: "Counts in its headline category.",
  bonus: "Counts in the bonus adoption percentage only.",
  informational: "Shown only; no score.",
  hygiene: "Web security hygiene panel; no score.",
  usage_preference: "AI usage preference; reported, no pass or fail.",
};

/** The scoring document of `2027-01`. */
export const scoring202701 = (base: CheckpointCatalog): ScoringDocument => {
  const total = Arr.reduce(version202701.categories, 0, (sum, category) => sum + category.weight);
  const byStable = new Map(
    Arr.map(version202701.checkpoints, (rule) => [rule.stableId, rule] as const),
  );
  return {
    version: methodology202701,
    spec: { href: `/api/v2/methodology/${methodology202701}` },
    category_weights: Rec.fromEntries(
      Arr.map(version202701.categories, (category) => [category.id, category.weight / total]),
    ),
    grade_bands: Arr.map(version202701.gradeBands, ([min_score, grade]) => ({ min_score, grade })),
    score_roles: roleText,
    checkpoints: Arr.map(definitions202701(base), (definition) => {
      const rule = byStable.get(definition.id);
      return {
        id: definition.id,
        legacy_id: definition.legacy_id,
        category: definition.category,
        max_score: rule?.points ?? null,
        score_role: rule?.role ?? "informational",
        evidence_tier: definition.evidence_tier,
        maturity: definition.maturity,
      };
    }),
  };
};

/** The changelog with `2027-01` first. */
export const changelogWith202701 = (): ReadonlyArray<ChangelogEntry> => [
  changelog202701,
  ...changelog(),
];

/** Every catalog version, newest first. */
export const versionsWith202701: ReadonlyArray<string> = [methodology202701, ...catalogVersions];

/** The spec document of `2027-01`. */
export const methodology202701Document = (
  base: CheckpointCatalog,
): Readonly<Record<string, unknown>> =>
  specDocument(methodology202701, {
    supported_versions: versionsWith202701,
    spec_version: arSpecVersion(),
    ar_practices: arPractices(),
    changelog: changelogWith202701(),
    checkpoints: definitions202701(base),
  });

/** The catalog queries that the public surfaces answer. */
export interface PublishedCatalog extends Pick<
  CheckpointCatalog,
  "list" | "lookup" | "methodology" | "scoring"
> {
  /**
   * The benchmark rates of a definition. Two versions can share a stable id
   * and measure different things. The legacy id names the row of one of them.
   */
  readonly aggregate: (definition: Definition) => ReturnType<CheckpointCatalog["aggregate"]>;
}

/**
 * The catalog of the public surfaces: `2027-01` and every older version. A
 * query without a version gets `2027-01`. The JSON API, the MCP server and
 * the A2A interface read this catalog, so they give the same answer.
 */
export const publishedCatalog = (base: CheckpointCatalog): PublishedCatalog => {
  const isCurrent = (version: string | null | undefined): boolean =>
    version === null || version === undefined || isHeadlineVersion(version);
  return {
    list: (options = {}) =>
      isCurrent(options.version)
        ? Arr.filter(definitions202701(base, options.includeRetired === true), (definition) =>
            matchesOptions(definition, options),
          )
        : base.list(options),
    lookup: (id, version) => {
      const found = Arr.findFirst(
        definitions202701(base, true),
        (definition) => definition.id === id || definition.legacy_id === id,
      );
      if (isCurrent(version)) {
        // An id that `2027-01` does not list resolves as in the version before it.
        return found._tag === "Some" ? Result.succeed(found.value) : base.lookup(id);
      }
      // The older catalog does not know the ids that `2027-01` introduced.
      return Result.mapError(base.lookup(id, version), (error) =>
        error.reason === "not_found" && found._tag === "Some"
          ? new CatalogLookupFailed({ reason: "not_in_version" })
          : error,
      );
    },
    methodology: (version) =>
      isCurrent(version)
        ? Result.succeed(methodology202701Document(base))
        : base.methodology(version),
    scoring: (version) =>
      isCurrent(version) ? Result.succeed(scoring202701(base)) : base.scoring(version),
    aggregate: (definition) => base.aggregate(definition.legacy_id),
  };
};

/** True for a version that `publishedCatalog` knows. */
export const isPublishedVersion = (version: string): boolean =>
  Arr.contains(versionsWith202701, version);
