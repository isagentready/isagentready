/**
 * Port of `Isagentready.Outcomes.CrawlerRegistry` (identities and user agent
 * match) and `ReferralClassifier`.
 *
 * Elixir matches a user agent with a caseless PCRE regex on bytes: only
 * ASCII letters fold, and `\s` is space, tab, line feed, vertical tab, form
 * feed and carriage return. A JavaScript `/i` and `\s` match more (for
 * example U+017F and U+00A0), so the port folds only ASCII letters and spells
 * out the white space.
 */
import { parseUri } from "@isagentready/scanner/uri";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** `CrawlerRegistry.version/0`. */
export const registryVersion = "2026-08-13";

/** `ReferralClassifier.version/0`. */
export const classifierVersion = "2026-08-13";

export interface CrawlerIdentity {
  readonly identity: string;
  readonly provider: string;
  readonly purpose: string;
  readonly url: string;
  /** The user agent token, in lower case. */
  readonly token: string;
}

/** `@entries`, in the Elixir order: the first match wins. */
export const crawlerIdentities: ReadonlyArray<CrawlerIdentity> = [
  {
    identity: "google_common",
    provider: "google",
    purpose: "search",
    url: "https://developers.google.com/crawling/ipranges/common-crawlers.json",
    token: "googlebot",
  },
  {
    identity: "bingbot",
    provider: "microsoft",
    purpose: "search",
    url: "https://www.bing.com/toolbox/bingbot.json",
    token: "bingbot",
  },
  {
    identity: "oai_searchbot",
    provider: "openai",
    purpose: "search",
    url: "https://openai.com/searchbot.json",
    token: "oai-searchbot",
  },
  {
    identity: "gptbot",
    provider: "openai",
    purpose: "training",
    url: "https://openai.com/gptbot.json",
    token: "gptbot",
  },
  {
    identity: "chatgpt_user",
    provider: "openai",
    purpose: "user_triggered",
    url: "https://openai.com/chatgpt-user.json",
    token: "chatgpt-user",
  },
];

/** PCRE `\s` without Unicode: space, tab, line feed, vertical tab, form feed, carriage return. */
const before = "(?:^|[ \\t\\n\\x0B\\f\\r;(])";
const after = "(?:[/ \\t\\n\\x0B\\f\\r;)]|$)";

const escape = (text: string): string => Str.replace(text, /[-/\\^$*+?.()|[\]{}]/gu, "\\$&");

/** `(?:^|[\s;(])Token(?:[\/\s;)]|$)` on an ASCII lower-cased user agent. */
const patterns: ReadonlyArray<readonly [CrawlerIdentity, RegExp]> = Arr.map(
  crawlerIdentities,
  (identity) => [identity, new RegExp(`${before}${escape(identity.token)}${after}`)] as const,
);

/** Lower-cases the ASCII letters only, as a caseless byte regex compares them. */
const asciiLower = (text: string): string =>
  Arr.join(
    Arr.map(Str.split(text, ""), (character) =>
      character >= "A" && character <= "Z" ? Str.toLowerCase(character) : character,
    ),
    "",
  );

/** `match_user_agent/1`. */
export const matchUserAgent = (userAgent: string): CrawlerIdentity | null => {
  const lowered = asciiLower(userAgent);
  return Option.getOrNull(
    Option.map(
      Arr.findFirst(patterns, ([, pattern]) => pattern.test(lowered)),
      ([identity]) => identity,
    ),
  );
};

interface Referral {
  readonly provider: string;
  readonly product: string;
  readonly evidenceKind: "classified_referral" | "self_declared_utm";
  readonly classifierVersion: string;
}

const referralHosts: ReadonlyMap<string, readonly [string, string]> = new Map([
  ["chatgpt.com", ["openai", "chatgpt"]],
  ["www.chatgpt.com", ["openai", "chatgpt"]],
]);

const utmSources: ReadonlyMap<string, readonly [string, string]> = new Map([
  ["chatgpt.com", ["openai", "chatgpt"]],
]);

/** `ReferralClassifier.classify/2`: the exact referer host first, then the UTM source. */
export const classifyReferral = (
  referer: string | null,
  utmSource: string | null,
): Referral | null => {
  const host = referer === null ? null : parseUri(referer).host;
  const byHost = host === null || host === undefined ? undefined : referralHosts.get(host);
  if (byHost !== undefined) {
    return {
      provider: byHost[0],
      product: byHost[1],
      evidenceKind: "classified_referral",
      classifierVersion,
    };
  }
  const byUtm = utmSource === null ? undefined : utmSources.get(utmSource);
  return byUtm === undefined
    ? null
    : {
        provider: byUtm[0],
        product: byUtm[1],
        evidenceKind: "self_declared_utm",
        classifierVersion,
      };
};
