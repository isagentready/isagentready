/**
 * E-mail addresses: the form that a person entered, and a canonical key for
 * identity. Every lookup, uniqueness rule, comparison, join and digest uses
 * the key. Delivery and display use the entered form. The rules are in
 * docs/architecture/d1-data-model.md ("Deliberate differences from Elixir").
 *
 * The code uses only the WHATWG `URL` and `String` APIs, so it runs in
 * Workers, Node and the browser.
 */
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/** Why an address is invalid. */
export const InvalidReason = Schema.Literals([
  "empty",
  "whitespace_or_control",
  "at_sign",
  "local_part",
  "local_part_too_long",
  "domain",
  "ip_literal",
  "too_long",
]);

/** An address that the rules do not accept. */
export class InvalidEmailAddress extends Schema.TaggedError<InvalidEmailAddress>()(
  "@isagentready/email-address/InvalidEmailAddress",
  { reason: InvalidReason },
) {}

/** An accepted address. */
export interface EmailAddress {
  /** The address as entered, without surrounding white space. For delivery and display. */
  readonly entered: string;
  /** The canonical key. For identity. */
  readonly key: string;
}

const encoder = new TextEncoder();
const octets = (value: string): number => encoder.encode(value).length;

/** White space and control characters, anywhere in the address. */
const SPACE_OR_CONTROL = /[\p{Cc}\p{Cf}\p{Z}\s]/u;

/**
 * The characters of a quoted local part, a comment, an IP literal or a list.
 * The rules accept the dot-atom form only (RFC 5322 3.2.3, extended to UTF-8).
 */
const LOCAL_FORBIDDEN = /["(),:;<>[\]\\]/;

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const IPV4 = /^\d+\.\d+\.\d+\.\d+$/;

const invalid = (reason: typeof InvalidReason.Type): Result.Result<never, InvalidEmailAddress> =>
  Result.fail(new InvalidEmailAddress({ reason }));

/**
 * The lower case of each code point on its own: locale-independent, and
 * without the context rule of the final sigma. Not full case folding: see
 * the data model document.
 */
const lowerCase = (value: string): string => {
  let out = "";
  for (const character of value) {
    out += Str.toLowerCase(character);
  }
  return out;
};

/** The local part of the key: NFC, lower case, NFC. */
const localKey = (local: string): Result.Result<string, InvalidEmailAddress> => {
  if (
    local === "" ||
    LOCAL_FORBIDDEN.test(local) ||
    Str.startsWith(".")(local) ||
    Str.endsWith(".")(local) ||
    Str.includes("..")(local)
  ) {
    return invalid("local_part");
  }
  const key = Str.normalize("NFC")(lowerCase(Str.normalize("NFC")(local)));
  return octets(key) > 64 ? invalid("local_part_too_long") : Result.succeed(key);
};

/**
 * The domain of the key: NFC, then the host of a WHATWG URL, which applies
 * UTS 46 (lower case, mapping, punycode), without one trailing dot.
 */
/** The host of a WHATWG URL for a domain, or `null` when the URL is invalid. */
const urlHost = (domain: string): string | null => {
  const href = `http://${Str.normalize("NFC")(domain)}/`;
  return URL.canParse(href) ? new URL(href).hostname : null;
};

/** Valid labels, at least two, within the length of a domain name. */
const validDomain = (host: string): boolean => {
  const labels = Str.split(".")(host);
  return (
    labels.length >= 2 && host.length <= 253 && Arr.every(labels, (label) => LABEL.test(label))
  );
};

const domainKey = (domain: string): Result.Result<string, InvalidEmailAddress> => {
  if (Str.startsWith("[")(domain)) {
    return invalid("ip_literal");
  }
  const host = domain === "" || /[/?#:@\\[\]%]/.test(domain) ? null : urlHost(domain);
  if (host === null) {
    return invalid("domain");
  }
  const withoutDot = Str.endsWith(".")(host) ? Str.slice(host, 0, -1) : host;
  if (IPV4.test(withoutDot)) {
    return invalid("ip_literal");
  }
  return validDomain(withoutDot) ? Result.succeed(withoutDot) : invalid("domain");
};

/** Parses an entered address into its entered form and its key. */
export const parseEmailAddress = (
  input: string,
): Result.Result<EmailAddress, InvalidEmailAddress> => {
  const entered = Str.trim(input);
  if (entered === "") {
    return invalid("empty");
  }
  if (SPACE_OR_CONTROL.test(entered)) {
    return invalid("whitespace_or_control");
  }
  const parts = Str.split("@")(entered);
  if (parts.length !== 2) {
    return invalid("at_sign");
  }
  const [local, domain = ""] = parts;
  return Result.flatMap(localKey(local), (localPart) =>
    Result.flatMap(domainKey(domain), (domainPart) => {
      const key = `${localPart}@${domainPart}`;
      return octets(key) > 254 ? invalid("too_long") : Result.succeed({ entered, key });
    }),
  );
};

/** The canonical key of an address. */
export const emailKey = (input: string): Result.Result<string, InvalidEmailAddress> =>
  Result.map(parseEmailAddress(input), (address) => address.key);

const GMAIL_DOMAINS: ReadonlyArray<string> = ["gmail.com", "googlemail.com"];

/**
 * The mailbox of the key of an address. A `+` tag and the dots of a Gmail
 * local part give other keys for the same mailbox, so the mailbox drops them.
 */
export const mailboxOf = (emailKey: string): string => {
  // A key has exactly one `@` (`parseEmailAddress`).
  const [address, domain = ""] = Str.split("@")(emailKey);
  const [local] = Str.split("+")(address);
  return GMAIL_DOMAINS.includes(domain)
    ? `${Str.replaceAll(".", "")(local)}@gmail.com`
    : `${local}@${domain}`;
};
