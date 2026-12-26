/**
 * Port of the WAF detection of `Isagentready.Scanning.Scanner`
 * (`detect_waf/1` and `waf_from_fetch_error/1`). See
 * `docs/features/waf-detection-spec.md`.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import type { WafInfo } from "./checkpoint.ts";
import { byteSize, downcase } from "./elixir.ts";
import type { FetchError } from "./fetch-errors.ts";
import type { Headers } from "./fetcher.ts";
import { elementStartsWith } from "./text-scan.ts";

/** The page parts that the detection reads. */
export interface WafPage {
  readonly headers: Headers;
  readonly body: string | null | undefined;
  readonly status: number;
}

type Match = Omit<Extract<WafInfo, { readonly detected: true }>, "detected">;

/** The page facts that the rules read. Header names are lowercase. */
interface Evidence {
  readonly headers: Headers;
  readonly status: number;
  readonly body: string;
  readonly wafAction: string;
  readonly cfMitigated: string;
  readonly server: string;
  readonly cookies: string;
}

/** One detection rule: the first rule whose test holds gives the match. */
type Rule = readonly [
  test: (evidence: Evidence) => boolean,
  provider: string,
  type: string,
  confidence: "high" | "medium",
];

const challenge = "Bot protection challenge";
const javascript = "JavaScript challenge";
const statusIn =
  (...statuses: ReadonlyArray<number>) =>
  (evidence: Evidence): boolean =>
    Arr.contains(statuses, evidence.status);
const anyOf = (value: string, needles: ReadonlyArray<string>): boolean =>
  Arr.some(needles, (needle) => Str.includes(value, needle));
const hasHeader = (evidence: Evidence, name: string): boolean =>
  evidence.headers[name] !== undefined;
const blocked = statusIn(403, 503);

// Header-based detection (highest confidence), in the order of `detect_by_headers/3`.
const headerRules: ReadonlyArray<Rule> = [
  [(e) => Str.includes(e.wafAction, "challenge"), "AWS WAF", javascript, "high"],
  [(e) => Str.includes(e.wafAction, "captcha"), "AWS WAF", "CAPTCHA", "high"],
  [(e) => Str.includes(e.cfMitigated, "challenge"), "Cloudflare", javascript, "high"],
  [
    (e) =>
      hasHeader(e, "cf-ray") &&
      e.status === 403 &&
      anyOf(e.body, ["cf-challenge-running", "challenges.cloudflare.com"]),
    "Cloudflare",
    javascript,
    "high",
  ],
  [(e) => hasHeader(e, "x-datadome") && e.status !== 200, "DataDome", challenge, "high"],
  [(e) => hasHeader(e, "x-iinfo") && blocked(e), "Imperva", challenge, "high"],
  [(e) => anyOf(e.server, ["sucuri", "cloudproxy"]) && blocked(e), "Sucuri", challenge, "high"],
  [(e) => Str.includes(e.server, "akamaighost") && blocked(e), "Akamai", challenge, "high"],
  [(e) => hasHeader(e, "x-kpsdk-ct") && statusIn(403, 429, 503)(e), "Kasada", challenge, "high"],
];

// Cookie-based detection (medium confidence), only for a status other than 200.
const cookieRules: ReadonlyArray<Rule> = [
  [(e) => Str.includes(e.cookies, "_px"), "PerimeterX", challenge, "medium"],
  [(e) => Str.includes(e.cookies, "datadome"), "DataDome", challenge, "medium"],
  [(e) => anyOf(e.cookies, ["incap_ses_", "reese84"]), "Imperva", challenge, "medium"],
  [(e) => Str.includes(e.cookies, "_abck"), "Akamai", challenge, "medium"],
];

const asciiCodeAt = (input: string, offset: number): number =>
  Option.getOrElse(Str.charCodeAt(input, offset), () => -1);

const skipAsciiSpaces = (input: string, offset: number): number => {
  let pos = offset;
  while (pos < input.length) {
    const code = asciiCodeAt(input, pos);
    if (code === 32 || (code >= 9 && code <= 13)) {
      pos += 1;
    } else {
      break;
    }
  }
  return pos;
};

const startsWithAsciiLower = (input: string, offset: number, lowerNeedle: string): boolean => {
  if (offset + lowerNeedle.length > input.length) {
    return false;
  }
  for (let index = 0; index < lowerNeedle.length; index += 1) {
    const code = asciiCodeAt(input, offset + index);
    const lower = code >= 65 && code <= 90 ? code + 32 : code;
    if (lower !== asciiCodeAt(lowerNeedle, index)) {
      return false;
    }
  }
  return true;
};

// `~r/<title[^>]*>\s*Vercel Security Checkpoint\s*<\/title>/i` and
// `~r/<title[^>]*>\s*Just a moment[^<]*<\/title>/i`, as linear character scans.
const matchVercelTitle = (input: string, offset: number): boolean => {
  const afterLead = skipAsciiSpaces(input, offset);
  const needle = "vercel security checkpoint";
  if (!startsWithAsciiLower(input, afterLead, needle)) {
    return false;
  }
  const afterText = skipAsciiSpaces(input, afterLead + needle.length);
  return startsWithAsciiLower(input, afterText, "</title>");
};

const matchJustAMomentTitle = (input: string, offset: number): boolean => {
  const afterLead = skipAsciiSpaces(input, offset);
  const needle = "just a moment";
  if (!startsWithAsciiLower(input, afterLead, needle)) {
    return false;
  }
  let close = afterLead + needle.length;
  while (close < input.length && input[close] !== "<") {
    close += 1;
  }
  return close < input.length && startsWithAsciiLower(input, close, "</title>");
};

const cloudflareChallengeMarker = /cf-chl-|cf-challenge-running/i;

const isGenericChallenge = (e: Evidence): boolean =>
  byteSize(e.body) < 3000 &&
  anyOf(downcase(e.body), ["challenge.js", "captcha", "verify you are human"]);

// Body-based detection (lowest confidence), in the order of `detect_by_body/2`.
const bodyRules: ReadonlyArray<Rule> = [
  [
    (e) => blocked(e) && Str.includes(downcase(e.body), "vercel security checkpoint"),
    "Vercel",
    javascript,
    "high",
  ],
  [
    (e) => blocked(e) && anyOf(downcase(e.body), ["recaptcha/enterprise.js", "recaptcha/api.js"]),
    "reCAPTCHA",
    "CAPTCHA",
    "medium",
  ],
  [
    (e) => blocked(e) && anyOf(downcase(e.body), ["hcaptcha.com", "js.hcaptcha.com"]),
    "hCaptcha",
    "CAPTCHA",
    "medium",
  ],
  [(e) => statusIn(403, 503, 202, 429)(e) && isGenericChallenge(e), "Unknown", challenge, "medium"],
  [
    (e) => e.status === 200 && elementStartsWith(e.body, "title", matchVercelTitle),
    "Vercel",
    javascript,
    "high",
  ],
  [
    (e) =>
      e.status === 200 &&
      elementStartsWith(e.body, "title", matchJustAMomentTitle) &&
      cloudflareChallengeMarker.test(e.body),
    "Cloudflare",
    javascript,
    "high",
  ],
];

const firstMatch = (rules: ReadonlyArray<Rule>, evidence: Evidence): Match | undefined =>
  Option.getOrUndefined(
    Option.map(
      Arr.findFirst(rules, ([test]) => test(evidence)),
      ([, provider, type, confidence]) => ({ provider, type, confidence }),
    ),
  );

/** `Scanner.detect_waf/1`: header evidence first, then cookies, then the body. */
export const detectWaf = (page: WafPage): WafInfo => {
  const evidence: Evidence = {
    headers: page.headers,
    status: page.status,
    body: page.body ?? "",
    wafAction: downcase(page.headers["x-amzn-waf-action"] ?? ""),
    cfMitigated: downcase(page.headers["cf-mitigated"] ?? ""),
    server: downcase(page.headers["server"] ?? ""),
    cookies: downcase(page.headers["set-cookie"] ?? ""),
  };
  const found =
    firstMatch(headerRules, evidence) ??
    (page.status === 200 ? undefined : firstMatch(cookieRules, evidence)) ??
    firstMatch(bodyRules, evidence);
  return found === undefined ? { detected: false } : { detected: true, ...found };
};

/**
 * `Scanner.waf_from_fetch_error/1`: a connection reset of the page fetch
 * suggests bot protection. Timeouts never reach this function.
 */
export const wafFromFetchError = (error: FetchError): WafInfo =>
  error._tag === "@isagentready/scanner/TransportError" && error.reason === "closed"
    ? { detected: true, provider: "Unknown", type: "Connection reset", confidence: "medium" }
    : { detected: false };
