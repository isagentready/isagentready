/**
 * The secret screen of `Isagentready.Discoverability`. The Elixir patterns run
 * without the `u` flag, so `\s` is ASCII white space and `\b` sees only ASCII
 * word characters. The patterns here spell out the ASCII classes, because
 * JavaScript `\s` also matches U+00A0 and other Unicode spaces. Without the
 * `u` flag, `i` here also folds only ASCII letters to the pattern letters.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { downcase, trimString } from "@isagentready/scanner/elixir";

const secretKeys: ReadonlyArray<string> = [
  "token",
  "access_token",
  "refresh_token",
  "session_token",
  "api_key",
  "secret",
  "password",
  "authorization",
  "cookie",
  "client_secret",
  "private_key",
  "credential",
  "credentials",
  "bearer",
];

const collapsedSecretKeys: ReadonlyArray<string> = Arr.map(secretKeys, (key) =>
  Str.replaceAll(key, "_", ""),
);

const space = "[\\t\\n\\v\\f\\r ]";
const nonSpace = "[^\\t\\n\\v\\f\\r ]";

// `@secret_value`.
const secretValue = new RegExp(
  `(?:\\bBearer${space}+${nonSpace}+|\\bsk-[A-Za-z0-9_-]{8,}|\\bgh[pousr]_[A-Za-z0-9]{8,}|\\biar_mon_[A-Za-z0-9_-]+|-----BEGIN [A-Z ]*PRIVATE KEY-----)`,
  "i",
);

// `@assignment`, scanned for each match as `Regex.scan/3` does.
const assignment = new RegExp(
  `([A-Za-z][A-Za-z0-9_-]{0,63})${space}*[:=]${space}*([^\\t\\n\\v\\f\\r &#]+)`,
  "g",
);

/**
 * Port of `secret_key?/1`: the key with camel case split, lower case, and
 * each run of other characters as one underscore. It matches a secret key as
 * it is, or with every underscore removed.
 */
export const isSecretKey = (key: string): boolean => {
  const normalized = trimString(
    Str.replace(downcase(Str.replace(key, /([a-z0-9])([A-Z])/g, "$1_$2")), /[^a-z0-9]+/g, "_"),
    "_",
  );
  const collapsed = Str.replaceAll(normalized, "_", "");
  return Arr.contains(secretKeys, normalized) || Arr.contains(collapsedSecretKeys, collapsed);
};

/** Port of `credential_value?/1`. */
export const isCredentialValue = (value: string): boolean => secretValue.test(value);

/** Port of `credential_assignment?/1`: a `key=value` or `key: value` with a secret key. */
export const isCredentialAssignment = (value: string): boolean => {
  for (const match of Str.matchAll(assignment)(value)) {
    if (isSecretKey(match[1] ?? "")) {
      return true;
    }
  }
  return false;
};
