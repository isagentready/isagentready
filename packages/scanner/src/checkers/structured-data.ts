/**
 * The `structured_data` checker (AI Search Signals). Port of
 * `Checkers.StructuredDataChecker`.
 *
 * | ID  | Check                         | Points |
 * | --- | ----------------------------- | ------ |
 * | 2.1 | JSON-LD present               | 20     |
 * | 2.2 | Organization / WebSite schema | 15     |
 * | 2.3 | Primary page schema           | 20     |
 * | 2.4 | Entity linking (@id)          | 10     |
 * | 2.6 | Schema validation             | 10     |
 * | 2.7 | FAQPage schema                | 10     |
 * | 2.8 | Author attribution            | 10     |
 * | 2.9 | Trust anchor pages            | 10     |
 *
 * Checkpoint 2.5 (BreadcrumbList) is retired. The JSON-LD and the HTML of a
 * scanned page are hostile input: each step reads them in linear time and
 * without recursion.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { Checker, CheckerInput, ScanTarget } from "../checker.ts";
import { type CheckerRules, elixirCheckerRules } from "../checker-rules.ts";
import type { CategoryResult, Checkpoint } from "../checkpoint.ts";
import type { JsonValue } from "../json.ts";
import type { JsonObject } from "./structured-data/json-ld.ts";
import { Fetcher, type FetcherShape } from "../fetcher.ts";
import { extractDomain } from "../helpers.ts";
import { flattenSchemaEntities } from "../html-metadata.ts";
import { parseDocument } from "../html/parser.ts";
import { pageJsonLd } from "../page-metadata.ts";
import { authorCheckpoint } from "./structured-data/author.ts";
import { faqCheckpoint } from "./structured-data/faq.ts";
import { pageSurface } from "./structured-data/page-surface.ts";
import {
  entityLinkingCheckpoint,
  jsonLdPresentCheckpoint,
  organizationCheckpoint,
  primarySchemaCheckpoint,
  schemaValidationCheckpoint,
  siteIdentityCheckpoint,
} from "./structured-data/schema.ts";
import { buildTextTree } from "./structured-data/text-tree.ts";
import { trustPagesCheckpoint } from "./structured-data/trust-pages.ts";

/** 2.1 and 2.2, or the merged site identity checkpoint of `2027-01`. */
const identityCheckpoints = (
  blocks: ReadonlyArray<JsonValue>,
  entities: ReadonlyArray<JsonObject>,
  domain: string,
  pageUrl: string,
  rule: CheckerRules["siteIdentity"],
): ReadonlyArray<Checkpoint> => {
  switch (rule) {
    case "split":
      return [jsonLdPresentCheckpoint(blocks, domain), organizationCheckpoint(entities, domain)];
    case "merged":
      return [siteIdentityCheckpoint(blocks, entities, domain, pageUrl)];
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/**
 * `StructuredDataChecker.check/4`. `fetcher` is `undefined` where the Elixir
 * checker runs without the `fetcher:` option: checkpoint 2.9 then skips. The
 * scanner always gives a fetcher. A page target gets no site identity and no
 * trust pages: both judge the site, not the page.
 */
export const checkStructuredData = (
  input: Pick<CheckerInput, "url" | "finalUrl" | "html">,
  fetcher: FetcherShape | undefined,
  rules: CheckerRules = elixirCheckerRules("2026-10-30"),
  target: ScanTarget = "site",
): Effect.Effect<CategoryResult> => {
  const html = input.html;
  const { blocks, broken } = pageJsonLd(html, rules.pageMetadata);
  const entities = flattenSchemaEntities(blocks);
  // One parse of the page serves every checkpoint.
  const document = parseDocument(html);
  const tree = buildTextTree(document);
  const pageUrl = input.finalUrl;
  const domain = extractDomain(pageUrl);
  const page = pageSurface(tree, entities, pageUrl, rules.pageSurface);
  const site = target === "site";
  return Effect.map(
    site
      ? Effect.map(
          trustPagesCheckpoint(pageUrl, html, tree.elements, fetcher, rules),
          (checkpoint): ReadonlyArray<Checkpoint> => [checkpoint],
        )
      : Effect.succeed<ReadonlyArray<Checkpoint>>([]),
    (trustPages) => {
      const checkpoints = [
        ...(site ? identityCheckpoints(blocks, entities, domain, pageUrl, rules.siteIdentity) : []),
        primarySchemaCheckpoint(page),
        entityLinkingCheckpoint(entities, blocks, domain),
        schemaValidationCheckpoint(blocks, entities, broken, rules.pageMetadata),
        faqCheckpoint(entities, document, {
          rule: rules.faqMatch,
          answers: rules.faqAnswers,
          pageUrl,
        }),
        authorCheckpoint(entities, page, tree, domain, pageUrl, rules.pageMetadata),
        ...trustPages,
      ];
      return {
        category: "structured_data",
        score: Arr.reduce(checkpoints, 0, (total, checkpoint) => total + checkpoint.score),
        max_score: Arr.reduce(checkpoints, 0, (total, checkpoint) => total + checkpoint.max_score),
        checkpoints,
      };
    },
  );
};

export const structuredDataChecker: Checker = {
  category: "structured_data",
  check: (input) =>
    Effect.gen(function* () {
      const fetcher = yield* Fetcher;
      return yield* checkStructuredData(input, fetcher, input.rules, input.target);
    }),
};
