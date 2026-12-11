/**
 * Converts a lowercase Unicode or ASCII domain to its ASCII (punycode) host,
 * or `None` when the host is invalid for DNS and favicon lookups.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const ASCII_DOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/u;
const FORBIDDEN_HOST_CHAR = /[\p{Cc}\s/?#@:\\[\]%_]/u;
const LABEL_SEPARATOR = /[.。\uFF0E\uFF61]/u;

/** The ASCII (punycode) host of a lowercase Unicode or ASCII domain, or `None`. */
export const toAsciiHost = (domain: string): Option.Option<string> => {
  if (domain.length > 253 || FORBIDDEN_HOST_CHAR.test(domain)) {
    return Option.none();
  }
  const labels = Str.split(domain, LABEL_SEPARATOR);
  if (
    labels.length < 2 ||
    !Arr.every(
      labels,
      (label) => label !== "" && !Str.startsWith(label, "-") && !Str.endsWith(label, "-"),
    )
  ) {
    return Option.none();
  }
  return Option.liftThrowable((host: string) => new URL(`https://${host}`))(domain).pipe(
    Option.filter(
      (parsed) =>
        parsed.pathname === "/" &&
        parsed.search === "" &&
        parsed.hash === "" &&
        parsed.port === "" &&
        parsed.username === "" &&
        parsed.password === "" &&
        parsed.hostname.length <= 253 &&
        ASCII_DOMAIN.test(parsed.hostname),
    ),
    Option.map((parsed) => parsed.hostname),
  );
};
