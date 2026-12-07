/**
 * Port of `Isagentready.PublicScanRoutes` and of the domain rules of
 * `PublicReport.Contract`: the canonical public domain of a scan, the result
 * paths, and the bare hostname check for shell commands.
 */
import { downcase, trim } from "@isagentready/scanner/elixir";
import { parseUri } from "@isagentready/scanner/uri";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/** The locales of the public pages. */
export const Locale = Schema.Literals(["en", "nl"]);
export type Locale = typeof Locale.Type;

/** The domain has no host, so no public result path exists for it. */
export class InvalidPublicDomain extends Schema.TaggedError<InvalidPublicDomain>()(
  "@isagentready/report/InvalidPublicDomain",
  { domain: Schema.String },
) {}

const schemePattern = /^https?:\/\//i;

/** `String.replace_leading/3`: removes every leading repetition of the prefix. */
const replaceLeading = (value: string, prefix: string): string => {
  let rest = value;
  while (Str.startsWith(rest, prefix)) {
    rest = Str.slice(rest, prefix.length);
  }
  return rest;
};

/**
 * `PublicScanRoutes.normalize_domain/1`: the host in lower case without
 * leading `www.` labels. A value without a scheme gets `https://`.
 */
export const normalizeDomain = (domain: string): Result.Result<string, InvalidPublicDomain> => {
  const url = schemePattern.test(domain) ? trim(domain) : `https://${trim(domain)}`;
  const host = parseUri(url).host;
  return typeof host === "string" && host !== ""
    ? Result.succeed(replaceLeading(downcase(host), "www."))
    : Result.fail(new InvalidPublicDomain({ domain }));
};

/** `PublicScanRoutes.latest_path/2` for a domain that is already canonical. */
export const latestPath = (locale: Locale, canonicalDomain: string): string =>
  `/${locale}/scan/${canonicalDomain}`;

/** `PublicScanRoutes.snapshot_path/3` for a domain that is already canonical. */
export const snapshotPath = (locale: Locale, canonicalDomain: string, scanId: string): string =>
  `${latestPath(locale, canonicalDomain)}/snapshots/${scanId}`;

const maxDomainBytes = 253;

/** `Contract.domain_pattern/0`: a bare hostname of at least two labels. */
export const domainPattern =
  "^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$";

const domainRegex = new RegExp(domainPattern);

/**
 * `Contract.validate_domain/1`: the domain in lower case when it is a bare
 * hostname that is safe in a shell command, else `null`.
 */
export const validateDomain = (domain: unknown): string | null =>
  typeof domain === "string" &&
  domain.length <= maxDomainBytes &&
  !Str.includes("\n")(domain) &&
  domainRegex.test(domain)
    ? downcase(domain)
    : null;

/** The verify texts of a checkpoint definition. */
export interface VerifyTexts {
  readonly command: string | null;
  readonly expect: string | null;
  readonly rescan: string;
}

const fill = (value: string, domain: string): string =>
  Str.replaceAll("{domain}", domain)(Str.replaceAll("{origin}", `https://${domain}`)(value));

/**
 * `Contract.fill_verify/2`: fills `{origin}` and `{domain}`. A `null` domain,
 * or a domain that `validateDomain` refuses, keeps the placeholders, so no
 * raw text goes into a shell command.
 */
export const fillVerify = <V extends VerifyTexts>(verify: V, domain: string | null): V => {
  const valid = domain === null ? null : validateDomain(domain);
  if (valid === null) {
    return verify;
  }
  return {
    ...verify,
    command: verify.command === null ? null : fill(verify.command, valid),
    expect: verify.expect === null ? null : fill(verify.expect, valid),
    rescan: fill(verify.rescan, valid),
  };
};

/** `Contract.verify_domain/1`: the host of the report domain when it is a bare hostname. */
export const verifyDomain = (domain: string): string | null => {
  const normalized = normalizeDomain(domain);
  return Result.isSuccess(normalized) ? validateDomain(normalized.success) : null;
};
