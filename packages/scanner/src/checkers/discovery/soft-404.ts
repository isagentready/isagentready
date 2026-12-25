/**
 * Port of `Discovery.Soft404`: checkpoint 1.13, soft-404 hygiene.
 *
 * Agents probe URLs to find resources. A site that answers an unknown path
 * with HTTP 200 and its app shell makes every path look like it exists. The
 * probe is a randomized root-level path (`/isagentready-missing-{token}`). It
 * is separate from the `/.well-known/` authenticity probe, because a locale
 * catch-all can answer 404 under `/.well-known/` and still soft-404 at the root.
 */
import * as Effect from "effect/Effect";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint } from "../../checkpoint.ts";
import { type CheckerRules, notMeasuredCheckpoint, probeFaultOf } from "../../checker-rules.ts";
import { slice, trim } from "../../elixir.ts";
import type { FetchError } from "../../fetch-errors.ts";
import { Fetcher, type FetcherShape, type PageResult } from "../../fetcher.ts";
import { sameOrigin } from "../../origin.ts";
import { asciiSpace } from "../../regex.ts";
import { authenticResource, sameOriginLinks, sanitizeToken } from "../../response-authenticity.ts";
import { UnsupportedFetcherOperation } from "../../fetch-errors.ts";
import { parseUri } from "../../uri.ts";
import { detectWaf } from "../../waf.ts";
import { retryAfterEvidence, type RetryAfterEvidence } from "./http-status.ts";
import { tagTextContains } from "./markup-scan.ts";
import { discoveryPoints } from "./points.ts";

const comparisonGraphemes = 8_192;
const id = "1.13";
const name = "Soft-404 hygiene";
const maxScore = discoveryPoints["1.13"].max;

const why =
  "Agents and crawlers rely on a real 404 or 410 status to know a resource is missing. A 200 with the app shell (soft 404) makes them believe every probed path exists, pollutes indexes, and hides broken links from monitoring.";

const references = [
  {
    title: "Google Search Central: soft 404 errors",
    url: "https://developers.google.com/search/docs/crawling-indexing/http-network-errors#soft-404-errors",
  },
  {
    title: "RFC 9110 section 15.5.5: 404 Not Found",
    url: "https://www.rfc-editor.org/rfc/rfc9110#name-404-not-found",
  },
];

export type Soft404Result =
  | {
      readonly _tag: "Missing";
      readonly url: string;
      readonly final_url: string;
      readonly status: number;
      readonly request_count: 1;
    }
  | {
      readonly _tag: "ValidRedirect";
      readonly url: string;
      readonly final_url: string;
      readonly status: number;
      readonly valid_redirect: true;
      readonly request_count: 3;
    }
  | { readonly _tag: "CrossOriginRedirect" }
  | { readonly _tag: "RateLimited"; readonly evidence: RetryAfterEvidence }
  | {
      readonly _tag: "Soft404";
      readonly url: string;
      readonly final_url: string;
      readonly status: number;
      readonly similar_to_home: boolean;
    }
  | { readonly _tag: "UnexpectedStatus"; readonly status: number }
  | { readonly _tag: "RequestFailed"; readonly reason: FetchError };

// The Elixir pattern `~r/\s+/` has no `u` flag: ASCII whitespace only. One class, one quantifier.
const spaceRun = new RegExp(`${asciiSpace}+`, "g");

/** `comparable/1`: the first 8,192 graphemes with whitespace runs collapsed, trimmed. */
const comparable = (body: string): string =>
  trim(Str.replace(slice(body, 0, comparisonGraphemes), spaceRun, " "));

const fetchPage = (fetcher: FetcherShape, url: string): Effect.Effect<PageResult, FetchError> =>
  fetcher.supports("fetchPageSameOrigin")
    ? fetcher.fetchPageSameOrigin(url)
    : Effect.fail(new UnsupportedFetcherOperation({}));

const isSuccess = (status: number): boolean =>
  Number.isInteger(status) && status >= 200 && status <= 299;

const isChallenge = (response: PageResult): boolean =>
  detectWaf({ status: response.status, body: response.body, headers: response.headers }).detected;

/** The title or the main heading says that the page does not exist. */
const namesMissingPage = (response: PageResult): boolean =>
  tagTextContains(response.body, ["title", "h1"], ["404", "not found"], "");

/** `genuine_page?/4`: authentic, not a bot challenge, and no 404 title or heading. */
const genuinePage = (
  baseUrl: string,
  url: string,
  baseline: string,
  response: PageResult,
): boolean =>
  authenticResource(baseUrl, url, baseline, response) &&
  !isChallenge(response) &&
  !namesMissingPage(response);

const rootPath = (url: string): boolean => {
  const path = parseUri(url).path;
  return path === undefined || path === "" || path === "/";
};

/** The direct fetch of the redirect target gives the same genuine page. */
const sameDirectPage = (
  fetcher: FetcherShape,
  baseUrl: string,
  finalUrl: string,
  baseline: string,
  response: PageResult,
): Effect.Effect<boolean> =>
  Effect.match(fetchPage(fetcher, finalUrl), {
    onFailure: () => false,
    onSuccess: (direct) =>
      direct.final_url === finalUrl &&
      genuinePage(baseUrl, finalUrl, baseline, direct) &&
      comparable(direct.body) === comparable(response.body),
  });

/** A control path next to the probe returns a real missing status on this origin. */
const controlMissing = (
  fetcher: FetcherShape,
  baseUrl: string,
  url: string,
): Effect.Effect<boolean> =>
  Effect.match(fetchPage(fetcher, `${url}-control`), {
    onFailure: () => false,
    onSuccess: (control) =>
      (control.status === 404 || control.status === 410) && sameOrigin(baseUrl, control.final_url),
  });

/**
 * `valid_redirect?/5`: the unknown path redirects to a page that the home
 * page links to, that page is genuine when fetched directly, and a control
 * path returns a real missing status.
 */
const validRedirect = (
  fetcher: FetcherShape,
  baseUrl: string,
  url: string,
  baseline: string,
  response: PageResult,
): Effect.Effect<boolean> => {
  const finalUrl = response.final_url;
  const linked = Arr.some(sameOriginLinks(baseUrl, baseline), ([, link]) => link === finalUrl);
  if (
    finalUrl === url ||
    rootPath(finalUrl) ||
    !linked ||
    !genuinePage(baseUrl, finalUrl, baseline, response)
  ) {
    return Effect.succeed(false);
  }
  return Effect.flatMap(sameDirectPage(fetcher, baseUrl, finalUrl, baseline, response), (same) =>
    same ? controlMissing(fetcher, baseUrl, url) : Effect.succeed(false),
  );
};

const classifySuccess = (
  fetcher: FetcherShape,
  baseUrl: string,
  url: string,
  baseline: string,
  response: PageResult,
  rule: CheckerRules["soft404"],
): Effect.Effect<Soft404Result> =>
  rule === "retry" && isChallenge(response) && !namesMissingPage(response)
    ? Effect.succeed({ _tag: "UnexpectedStatus", status: response.status })
    : Effect.map(validRedirect(fetcher, baseUrl, url, baseline, response), (valid): Soft404Result =>
        valid
          ? {
              _tag: "ValidRedirect",
              url,
              final_url: response.final_url,
              status: response.status,
              valid_redirect: true,
              request_count: 3,
            }
          : {
              _tag: "Soft404",
              url,
              final_url: response.final_url,
              status: response.status,
              similar_to_home: comparable(baseline) === comparable(response.body),
            },
      );

const classifyResponse = (
  fetcher: FetcherShape,
  baseUrl: string,
  url: string,
  baseline: string,
  response: PageResult,
  rule: CheckerRules["soft404"],
): Effect.Effect<Soft404Result> => {
  const finalUrl = response.final_url;
  if (!sameOrigin(baseUrl, finalUrl)) {
    return Effect.succeed({ _tag: "CrossOriginRedirect" });
  }
  if (response.status === 404 || response.status === 410) {
    return Effect.succeed({
      _tag: "Missing",
      url,
      final_url: finalUrl,
      status: response.status,
      request_count: 1,
    });
  }
  if (response.status === 429) {
    return Effect.succeed({ _tag: "RateLimited", evidence: retryAfterEvidence(response.headers) });
  }
  return isSuccess(response.status)
    ? classifySuccess(fetcher, baseUrl, url, baseline, response, rule)
    : Effect.succeed({ _tag: "UnexpectedStatus", status: response.status });
};

/**
 * `verify/4`: checks an unknown path. A redirect passes only with
 * independent evidence that the target is a real page and that the site is
 * not a catch-all.
 */
export const verifySoft404 = (
  baseUrl: string,
  baseline: string,
  token: Effect.Effect<string>,
  rule: CheckerRules["soft404"] = "single",
): Effect.Effect<Soft404Result, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const url = `${baseUrl}/isagentready-missing-${sanitizeToken(yield* token)}`;
    const response = yield* Effect.result(fetchPage(fetcher, url));
    return Result.isSuccess(response)
      ? yield* classifyResponse(fetcher, baseUrl, url, baseline, response.success, rule)
      : { _tag: "RequestFailed", reason: response.failure };
  });

const codeExample = `# Phoenix: let unmatched routes reach a real 404 instead of a catch-all redirect
# Express:
app.use((req, res) => {
  res.status(404).type("text/markdown").send("# Not found\\n\\nSee /sitemap.xml and /llms.txt");
});
# Nginx: never rewrite unknown paths to index.html for non-SPA routes
try_files $uri $uri/ =404;`;

const base = { id, name, max_score: maxScore, why, references } as const;

const rateLimited = (evidence: RetryAfterEvidence): Checkpoint => {
  const valid = evidence.retry_after_valid;
  return {
    ...base,
    status: valid ? "partial" : "fail",
    score: valid ? discoveryPoints["1.13"].partial : 0,
    reason_code: valid ? "missing_path_throttled" : "rate_limit_retry_after_invalid",
    observed: { ...evidence, http_status: 429 },
    details: valid
      ? "The missing-path probe was throttled with a valid Retry-After instruction."
      : "The missing-path probe returned HTTP 429 without a valid Retry-After instruction.",
    recommendation:
      "Return accurate missing statuses and include a valid Retry-After instruction when throttling.",
    code_example: null,
  };
};

const soft404 = (url: string, status: number, similarToHome: boolean): Checkpoint => ({
  ...base,
  status: "fail",
  score: 0,
  reason_code: "soft_404_detected",
  observed: { url, http_status: status, similar_to_home: similarToHome },
  details:
    "A randomized unknown path (%{url}) returned HTTP %{status} with %{shell} instead of a 404 (soft 404).",
  details_bindings: {
    url,
    status: String(status),
    shell: similarToHome ? "the same content as the home page" : "page content",
  },
  recommendation:
    "Return a real HTTP 404 (or 410) status for paths that do not exist, never a 200 with the app shell. Give the 404 body a short pointer to your sitemap, llms.txt or docs index, and verify with `curl -sI https://yourdomain.com/some-missing-path` (the status line must read 404).",
  code_example: codeExample,
});

/** Whether two URLs differ after normalization. A redirect can change only the query. */
const isRedirect = (url: string, finalUrl: string): boolean =>
  URL.parse(url)?.href !== URL.parse(finalUrl)?.href;

/**
 * A soft 404 after a redirect: the status is that of the redirect target. The
 * text does not show the target, because its path and its query can hold a
 * token or an e-mail address.
 */
const redirectedSoft404 = (checkpoint: Checkpoint): Checkpoint => ({
  ...checkpoint,
  details:
    "A randomized unknown path (%{url}) redirected to another URL on this origin, which returned HTTP %{status}. The final response for a missing page must be HTTP 404 or 410 (soft 404).",
  recommendation:
    "Answer a path that does not exist with HTTP 404 or 410, not with a redirect to a page that returns HTTP 200. Check it with `curl -sL -D - -o /dev/null https://yourdomain.com/some-missing-path`: the last status line must read 404 or 410.",
});

const unexpectedStatus = (status: number): Checkpoint => ({
  ...base,
  status: "partial",
  score: discoveryPoints["1.13"].partial,
  reason_code: "missing_path_unexpected_status",
  observed: { http_status: status },
  details:
    "A randomized unknown path returned HTTP %{status} rather than 404 or 410, so agents cannot reliably classify it as missing.",
  details_bindings: { status: String(status) },
  recommendation:
    "Answer unknown paths with HTTP 404 (or 410 for removed resources) instead of %{status}. Redirecting or challenging unknown paths hides whether a resource exists.",
  recommendation_bindings: { status: String(status) },
  code_example: codeExample,
});

const crossOriginRedirect: Checkpoint = {
  ...base,
  status: "partial",
  score: discoveryPoints["1.13"].partial,
  reason_code: "missing_path_cross_origin_redirect",
  observed: {},
  details: "A randomized unknown path redirected to another origin instead of returning 404.",
  recommendation:
    "Answer unknown paths on this origin with HTTP 404 instead of redirecting them elsewhere.",
  code_example: codeExample,
};

const unverified: Checkpoint = {
  ...base,
  status: "skip",
  score: 0,
  max_score: 0,
  details: "The missing-path probe could not be completed, so soft-404 behavior was not evaluated.",
  recommendation: null,
  code_example: null,
};

/** `checkpoint/1`: checkpoint 1.13 from the probe result. */
export const soft404Checkpoint = (
  result: Soft404Result,
  texts: CheckerRules["evidenceTexts"] = "elixir",
  probeTimeout: CheckerRules["probeTimeout"] = "fail",
): Checkpoint => {
  switch (result._tag) {
    case "ValidRedirect":
      return {
        ...base,
        status: "pass",
        score: maxScore,
        observed: {
          url: result.url,
          final_url: result.final_url,
          status: result.status,
          valid_redirect: true,
          request_count: 3,
        },
        details:
          "An unknown path redirects to a separately verified linked resource; a control path returns a real missing status.",
        recommendation: null,
        code_example: null,
      };
    case "RateLimited":
      return rateLimited(result.evidence);
    case "Missing":
      return {
        ...base,
        status: "pass",
        score: maxScore,
        details:
          "A randomized unknown path (%{url}) returned HTTP %{status}, so agents can tell missing resources apart from real pages.",
        details_bindings: { url: result.url, status: String(result.status) },
        recommendation: null,
        code_example: null,
      };
    case "Soft404": {
      const checkpoint = soft404(result.url, result.status, result.similar_to_home);
      return texts === "plain" && isRedirect(result.url, result.final_url)
        ? redirectedSoft404(checkpoint)
        : checkpoint;
    }
    case "UnexpectedStatus":
      return unexpectedStatus(result.status);
    case "CrossOriginRedirect":
      return crossOriginRedirect;
    case "RequestFailed": {
      const fault = probeFaultOf({ ok: false, error: result.reason });
      return fault === undefined
        ? unverified
        : notMeasuredCheckpoint({ probeTimeout }, unverified, fault);
    }
    default: {
      const exhaustive: never = result;
      return exhaustive;
    }
  }
};
