/**
 * Port of `DiscoveryChecker`: the AI Content Discovery category (1.1 to
 * 1.15, weight 30%).
 *
 * The checker reads robots.txt first, runs the checks on the page itself,
 * then runs the probes that need more fetches at the same time within 12
 * seconds. A probe that dies or runs past the deadline gives the timeout
 * checkpoint of its id. The modules in `discovery/` hold the checkpoints.
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { Checker, CheckerInput } from "../checker.ts";
import { type CheckerRules, probeTimeoutCheckpoint } from "../checker-rules.ts";
import type { CategoryResult, Checkpoint } from "../checkpoint.ts";
import { TransportError } from "../fetch-errors.ts";
import type { Fetcher, TextResult } from "../fetcher.ts";
import {
  extractBaseUrl,
  extractDomain,
  type ParallelResult,
  percentToken,
  robotMatchTarget,
  runParallel,
} from "../helpers.ts";
import { homepageUrl } from "../homepage-url.ts";
import { interstitialHost } from "../interstitial.ts";
import { isJsonArray } from "../json.ts";
import { randomToken } from "../nondeterminism.ts";
import { type MissingPathResult, verifyMissingPath } from "../response-authenticity.ts";
import { parseUri } from "../uri.ts";
import {
  checkAgentsMd,
  checkContentContracts,
  checkContentNegotiation,
} from "./discovery/content.ts";
import { checkContentUsage } from "./discovery/content-usage.ts";
import { checkDnsAid } from "./discovery/dns-aid.ts";
import { type Fetched, plainText } from "./discovery/fetch.ts";
import { checkLinkHeaders } from "./discovery/links.ts";
import {
  attachAuthenticity,
  checkBotAccess,
  checkContentFreshness,
  checkMetaRobots,
} from "./discovery/page-signals.ts";
import { checkPricingPage } from "./discovery/pricing-page.ts";
import { checkAiCrawlerDirectives, checkRobotsTxt, robotsBodyUnder } from "./discovery/robots.ts";
import { checkLlmsTxt, checkSitemap } from "./discovery/sitemap-llms.ts";
import { soft404Checkpoint, type Soft404Result, verifySoft404 } from "./discovery/soft-404.ts";
import { linkedPaths } from "./discovery/linked-paths.ts";
import { type DiscoveryId, discoveryPoints } from "./discovery/points.ts";

/** Total deadline of robots.txt and the discovery probes, in milliseconds. */
const discoveryProbeMillis = 12_000;

const robotsTimeout: Fetched<TextResult> = {
  ok: false,
  error: new TransportError({ reason: "timeout" }),
};

const fetchRobotsBounded = (url: string): Effect.Effect<Fetched<TextResult>, never, Fetcher> =>
  Effect.map(
    Effect.timeoutOption(plainText(url), discoveryProbeMillis),
    Option.getOrElse(() => robotsTimeout),
  );

const remainingProbeMillis = (startedAt: number): Effect.Effect<number> =>
  Effect.map(Clock.currentTimeMillis, (now) =>
    Math.max(discoveryProbeMillis - (now - startedAt), 1),
  );

/** `attach_authenticity/2`: the missing-path probe result for the bindings of 1.8. */
const authenticityBindings = (result: MissingPathResult): readonly [string, string] => {
  switch (result._tag) {
    case "Missing":
      return ["genuine_missing_response", String(result.status)];
    case "Soft404":
      return ["soft_404", String(result.status)];
    default:
      return ["verification_unavailable", "unknown"];
  }
};

const unavailable: readonly [string, string] = ["verification_unavailable", "unknown"];

const hasApiSurface = (surfaces: CheckerInput["surfaces"]): boolean =>
  isJsonArray(surfaces) && Arr.contains(surfaces, "api");

type ProbeOutput =
  | { readonly kind: "checkpoint"; readonly checkpoint: Checkpoint }
  | { readonly kind: "bindings"; readonly bindings: readonly [string, string] };

/** A checkpoint probe with the id and maximum score of its timeout checkpoint. */
type Probe = readonly [Effect.Effect<Checkpoint, never, Fetcher>, id: DiscoveryId];

/** The checkpoint of a probe result. A failed probe gives its timeout checkpoint. */
const probedCheckpoint = (
  rules: CheckerRules,
  id: DiscoveryId,
  checkpoint: Checkpoint | undefined,
): Checkpoint => checkpoint ?? probeTimeoutCheckpoint(rules, id, discoveryPoints[id].max);

const okValue = <A>(result: ParallelResult<A> | undefined): A | undefined =>
  result?._tag === "Ok" ? result.value : undefined;

/** The probes run at the same time. A failed probe gives its timeout checkpoint. */
const runProbes = (
  probes: ReadonlyArray<Probe>,
  authenticity: Effect.Effect<readonly [string, string], never, Fetcher>,
  rules: CheckerRules,
  timeoutMillis: number,
): Effect.Effect<
  {
    readonly checkpoints: ReadonlyArray<Checkpoint>;
    readonly authenticity: readonly [string, string];
  },
  never,
  Fetcher
> =>
  Effect.map(
    runParallel(
      [
        ...Arr.map(probes, ([probe]) =>
          Effect.map(probe, (checkpoint): ProbeOutput => ({ kind: "checkpoint", checkpoint })),
        ),
        Effect.map(authenticity, (bindings): ProbeOutput => ({ kind: "bindings", bindings })),
      ],
      timeoutMillis,
    ),
    (results) => {
      const last = results[probes.length];
      return {
        checkpoints: Arr.map(probes, ([, id], index) => {
          const output = okValue(results[index]);
          return probedCheckpoint(
            rules,
            id,
            output?.kind === "checkpoint" ? output.checkpoint : undefined,
          );
        }),
        authenticity:
          last?._tag === "Ok" && last.value.kind === "bindings" ? last.value.bindings : unavailable,
      };
    },
  );

/** 1.13: the probe, and one more probe when the first cannot run (`soft404: "retry"`). */
const soft404Probe = (
  baseUrl: string,
  html: string,
  rule: CheckerRules["soft404"],
): Effect.Effect<Soft404Result, never, Fetcher> => {
  const probe = verifySoft404(
    baseUrl,
    html,
    randomToken("discovery.soft_404_missing_path", 12),
    rule,
  );
  switch (rule) {
    case "single":
      return probe;
    case "retry":
      return Effect.filterOrElse(
        probe,
        (first) => first._tag !== "RequestFailed",
        () => probe,
      );
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/**
 * The page that robots.txt and the probes belong to: the final page. When a
 * page of another site stands before the scanned URL, it is the scanned URL,
 * and the content of the other page does not count.
 */
const ownPage = (input: CheckerInput): Pick<CheckerInput, "url" | "html" | "headers"> =>
  input.rules.discoveryOrigin === "requested" ||
  interstitialHost(input.requestedUrl, input.finalUrl) === undefined
    ? { url: input.finalUrl, html: input.html, headers: input.headers }
    : { url: input.url, html: "", headers: {} };

/** The paths that the 1.2 rule reads, or `null` when the rule of the version reads none. */
const crawlerPathsOf = (input: CheckerInput): ReadonlyArray<string> | null => {
  switch (input.rules.crawlerPaths) {
    case "any_restriction":
      return null;
    case "linked_paths": {
      const page = ownPage(input);
      return linkedPaths(page.html, page.url, input.target);
    }
    default: {
      const exhaustive: never = input.rules.crawlerPaths;
      return exhaustive;
    }
  }
};

const sumOf = (checkpoints: ReadonlyArray<Checkpoint>, key: "score" | "max_score"): number =>
  Arr.reduce(checkpoints, 0, (sum, checkpoint) => sum + checkpoint[key]);

const categoryResult = (checkpoints: ReadonlyArray<Checkpoint>): CategoryResult => ({
  category: "discovery",
  score: sumOf(checkpoints, "score"),
  max_score: sumOf(checkpoints, "max_score"),
  checkpoints,
});

/** A character that a URL path or query can hold (RFC 3986). curl expands `[` and `{`. */
const urlCharacter = /^[A-Za-z0-9\-._~:/?#@!$&'()*+,;=%]$/;

/** The character in a URL: as it is, or percent-encoded when a URL cannot hold it. */
const inUrl = (character: string): string =>
  urlCharacter.test(character)
    ? character
    : Arr.join(Arr.map(Array.from(new TextEncoder().encode(character)), percentToken), "");

/**
 * The scanned URL as one argument of an example command. A page path comes
 * from the person who asks for the scan. Only a quote can end the argument, so
 * the shell reads it from its own part. An escape such as `%27` can name
 * another resource, so a character that a URL can hold gets no escape.
 */
const shellUrl = (url: string): string =>
  `'${Arr.join(
    Arr.map(Array.from(url), (character) => (character === "'" ? "'\\''" : inUrl(character))),
    "",
  )}'`;

/**
 * The page target: 1.8, 1.2, 1.5, 1.6, 1.7 and 1.9 of the page. The checker
 * reads robots.txt for 1.2. It probes no other location of the origin, so
 * 1.8 has no missing-path evidence, and 1.9 judges the links of the page
 * without the API rule: a page scan does not know the API surface.
 */
const checkPage = (input: CheckerInput): Effect.Effect<CategoryResult, never, Fetcher> =>
  Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    const { url, html, headers, rules } = input;
    const own = ownPage(input);
    const exampleUrl = shellUrl(url);
    const robots = yield* fetchRobotsBounded(`${extractBaseUrl(url)}/robots.txt`);
    const timeoutMillis = yield* remainingProbeMillis(startedAt);
    const [links, negotiation] = yield* runParallel(
      [
        checkLinkHeaders(own.url, own.html, own.headers, exampleUrl, false, "page"),
        checkContentNegotiation(own.url, own.html, own.headers, exampleUrl, "page"),
      ],
      timeoutMillis,
    );
    return categoryResult([
      checkBotAccess(
        input.pageStatus,
        html,
        headers,
        exampleUrl,
        rules.botAccess,
        input.pageFailure,
        "page",
        interstitialHost(input.requestedUrl, input.finalUrl),
      ),
      checkAiCrawlerDirectives(
        robots,
        crawlerPathsOf(input),
        rules.robotsTxt,
        rules.robotsEvidence,
        Arr.dedupe([robotMatchTarget(url), robotMatchTarget(own.url)]),
        rules.probeTimeout,
      ),
      probedCheckpoint(rules, "1.7", okValue(negotiation)),
      checkMetaRobots(html, headers, rules.pageMetadata),
      checkContentFreshness(html),
      probedCheckpoint(rules, "1.9", okValue(links)),
    ]);
  });

const checkSite = (input: CheckerInput): Effect.Effect<CategoryResult, never, Fetcher> =>
  Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    const { url, html, headers } = input;
    const own = ownPage(input);
    const homepageBaseUrl = extractBaseUrl(own.url);
    const probedUrl = homepageUrl(input.rules.discoveryOrigin, input.url, input.finalUrl);
    const baseUrl = extractBaseUrl(probedUrl);
    const domain = extractDomain(url);
    const exampleUrl = `https://${domain}/`;
    const sitemapDomain = parseUri(homepageBaseUrl).host ?? domain;
    // An example for the owner names the host that the probes use, also `www`.
    const probedDomain = input.rules.discoveryOrigin === "homepage" ? sitemapDomain : domain;

    const robots = yield* fetchRobotsBounded(`${baseUrl}/robots.txt`);
    const body = robotsBodyUnder(robots, input.rules.robotsTxt);
    const robotsCheckpoint = checkRobotsTxt(
      robots,
      baseUrl,
      probedDomain,
      input.rules.robotsTxt,
      input.rules.evidenceTexts,
    );
    const crawlersCheckpoint = checkAiCrawlerDirectives(
      robots,
      crawlerPathsOf(input),
      input.rules.robotsTxt,
      input.rules.robotsEvidence,
      null,
      input.rules.probeTimeout,
    );
    const metaRobotsCheckpoint = checkMetaRobots(html, headers, input.rules.pageMetadata);
    const freshnessCheckpoint = checkContentFreshness(html);
    const usageCheckpoint = checkContentUsage(url, headers, body, "site", input.rules.robotsTxt);

    const timeoutMillis = yield* remainingProbeMillis(startedAt);
    const probeList: ReadonlyArray<Probe> = Arr.filter(
      [
        [
          checkLinkHeaders(
            own.url,
            own.html,
            own.headers,
            exampleUrl,
            hasApiSurface(input.surfaces),
          ),
          "1.9",
        ],
        [
          checkSitemap(
            homepageBaseUrl,
            baseUrl,
            body,
            sitemapDomain,
            input.rules.evidenceTexts,
            input.rules.sitemap,
            input.rules.probeTimeout,
          ),
          "1.3",
        ],
        [checkLlmsTxt(homepageBaseUrl, sitemapDomain), "1.4"],
        [checkContentNegotiation(own.url, own.html, own.headers, exampleUrl), "1.7"],
        [checkAgentsMd(baseUrl, probedDomain), "1.11"],
        [checkContentContracts(baseUrl, own.html), "1.12"],
        // 1.13 probes a root-level path: that is what agents hit, and a locale
        // catch-all that answers 404 under /.well-known/ can still soft-404 at the root.
        [
          Effect.map(soft404Probe(baseUrl, html, input.rules.soft404), (result) =>
            soft404Checkpoint(result, input.rules.evidenceTexts, input.rules.probeTimeout),
          ),
          "1.13",
        ],
        [checkDnsAid(domain), "1.14"],
        [checkPricingPage(homepageBaseUrl, own.html), "1.15"],
      ],
      ([, id]) => !Arr.contains(input.rules.retired, id),
    );
    const { checkpoints: probed, authenticity } = yield* runProbes(
      probeList,
      Effect.map(
        verifyMissingPath(baseUrl, html, {
          token: randomToken("discovery.authenticity_missing_path", 12),
        }),
        authenticityBindings,
      ),
      input.rules,
      timeoutMillis,
    );
    const probedById = new Map(Arr.map(probed, (checkpoint) => [checkpoint.id, checkpoint]));
    const botAccess = attachAuthenticity(
      checkBotAccess(
        input.pageStatus,
        html,
        headers,
        exampleUrl,
        input.rules.botAccess,
        input.pageFailure,
        "site",
        interstitialHost(input.requestedUrl, input.finalUrl),
      ),
      authenticity[0],
      authenticity[1],
    );
    const checkpoints = Arr.filter(
      [
        botAccess,
        robotsCheckpoint,
        crawlersCheckpoint,
        probedById.get("1.3"),
        probedById.get("1.4"),
        probedById.get("1.7"),
        metaRobotsCheckpoint,
        freshnessCheckpoint,
        probedById.get("1.9"),
        usageCheckpoint,
        probedById.get("1.11"),
        probedById.get("1.12"),
        probedById.get("1.13"),
        probedById.get("1.14"),
        probedById.get("1.15"),
      ],
      (checkpoint): checkpoint is Checkpoint => checkpoint !== undefined,
    );
    return categoryResult(checkpoints);
  });

const check = (input: CheckerInput): Effect.Effect<CategoryResult, never, Fetcher> =>
  input.target === "page" ? checkPage(input) : checkSite(input);

export const discoveryChecker: Checker = { category: "discovery", check };
