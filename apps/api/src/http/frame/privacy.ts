/**
 * Request data in logs without secrets or personal data. Port of
 * `Isagentready.RequestPrivacy` and of the URL part of
 * `Isagentready.SentryScrubber`.
 *
 * The Worker logs the method, the redacted path and the status of each
 * request. It never logs a client address, a header value, a request body
 * or a query value whose key is sensitive.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const TOKEN_PATH =
  /^((?:\/(?:en|nl))?\/(?:verify|unsubscribe|reports|monitoring\/email\/verify|monitoring\/recovery)|\/internal\/reports\/download)\/.+$/su;

/** `URI.decode/1`. A path with a broken escape stays as it is. */
const decodePath = (path: string): string =>
  Option.getOrElse(Option.liftThrowable(decodeURIComponent)(path), () => path);

/**
 * Keeps the route prefix of a signed-token path and removes its token and
 * each segment after it (`RequestPrivacy.redact_path/1`).
 */
export const redactPath = (path: string): string => {
  const diagnostic = Str.replaceAll(decodePath(path), /\/+/gu, "/");
  const match = TOKEN_PATH.exec(diagnostic);
  return match === null ? path : `${match[1] ?? ""}/[FILTERED]`;
};

/**
 * The terms of a sensitive query key: the defaults of `Sentry.Scrubber`, the
 * `:sensitive_parameters` of the application and the site audit keys. A key
 * is sensitive when it contains one of the terms, without regard to case.
 */
const SENSITIVE_TERMS: ReadonlyArray<string> = [
  "auth",
  "token",
  "secret",
  "password",
  "passwd",
  "pwd",
  "key",
  "jwt",
  "bearer",
  "sso",
  "saml",
  "csrf",
  "xsrf",
  "credentials",
  "session",
  "sid",
  "identity",
  "authorization",
  "email",
  "management_token",
  "webhook_secret",
  "recovery_token",
  "access_token",
  "confirmation_token",
  "site_audit_owner",
  "site_audit_access",
  "owner_hash",
];

const isSensitiveKey = (key: string): boolean => {
  const lower = Str.toLowerCase(key);
  return Arr.some(SENSITIVE_TERMS, (term) => Str.includes(term)(lower));
};

/** A URL for a log line: the redacted path and the query with each sensitive value filtered. */
export const scrubUrl = (url: URL): string => {
  const params = Arr.map(
    [...url.searchParams.entries()],
    ([key, value]) =>
      `${encodeURIComponent(key)}=${encodeURIComponent(isSensitiveKey(key) ? "[FILTERED]" : value)}`,
  );
  return params.length === 0
    ? redactPath(url.pathname)
    : `${redactPath(url.pathname)}?${Arr.join(params, "&")}`;
};
