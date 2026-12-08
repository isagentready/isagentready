/**
 * Content rules for the public repository. Each rule scans one line of a text
 * file. The rules find a 1Password `op:` reference, a numbered `workers.dev`
 * account host and an e-mail address that is not on the allow-list.
 *
 * The CI job runs these rules on each tracked file (`src/main.ts`). The
 * public export runs the same rules on the exported tree.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

export interface ContentFinding {
  readonly check: "workers-subdomain" | "op-reference" | "email";
  readonly path: string;
  readonly detail: string;
}

/** A 1Password secret reference. The pattern does not match its own source line. */
const OP_REFERENCE_PATTERN = /op:\/\//u;

/** A numbered `workers.dev` account subdomain: a name, a dash and two or more digits. */
const WORKERS_SUBDOMAIN_PATTERN = /\b[a-z0-9-]+-[0-9]{2,}\.workers\.dev\b/iu;

/** An e-mail-like string. */
const EMAIL_PATTERN = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/gu;

/** Public role addresses and cited third-party role addresses. */
const ALLOWED_EMAILS: ReadonlySet<string> = new Set([
  "hello@isagentready.com",
  "hello@send.isagentready.com",
  "security@isagentready.com",
  "privacy@isagentready.com",
  "support@isagentready.com",
  "contact@isagentready.com",
  "claudebot@anthropic.com",
  // Placeholder form labels in i18n catalogs and URL-auth test fixtures
  "you@company.com",
  "jij@bedrijf.nl",
  "pw@x.com",
  "user@chatgpt.com",
]);

/** Synthetic domains for tests, schemas and documentation examples. */
const ALLOWED_EMAIL_DOMAIN_SUFFIXES: ReadonlyArray<string> = [
  ".example",
  ".example.com",
  ".example.org",
  ".example.net",
  ".test",
  ".invalid",
];

const ALLOWED_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  "example.com",
  "example.org",
  "example.net",
  "mail.example",
  "localhost.localdomain",
]);

/**
 * Addresses that only a test file may hold, as local part and domain. The pairs keep this file
 * free of the addresses, because the rules also scan this file and it is not a test path.
 */
const TEST_ONLY_ADDRESS_PARTS: ReadonlyArray<readonly [string, string]> = [
  ["a", "b.co"],
  ["user", "ex.com"],
  ["user", "checkout.stripe.com"],
  ["u", "xn--bcher-kva.examplbe"],
];

const ALLOWED_TEST_ONLY_EMAILS: ReadonlySet<string> = new Set(
  Arr.map(TEST_ONLY_ADDRESS_PARTS, ([local, domain]) => `${local}@${domain}`),
);

const ALLOWED_TEST_ONLY_DOMAINS: ReadonlySet<string> = new Set([
  "example.nl",
  "example.de",
  "-example.com",
]);

/** File extensions that the content rules skip. */
const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".wasm",
]);

/** True when the content rules skip the file at `relativePath`. */
export const isBinaryPath = (relativePath: string): boolean =>
  Option.match(Str.lastIndexOf(".")(relativePath), {
    onNone: () => false,
    onSome: (dot) => BINARY_EXTENSIONS.has(Str.toLowerCase(Str.slice(dot)(relativePath))),
  });

const isTestPath = (relativePath: string): boolean =>
  /(^|\/)(test|tests)\//u.test(relativePath) || /\.test\.tsx?$/u.test(relativePath);

const domainOfEmail = (email: string): Option.Option<string> =>
  Option.map(Str.lastIndexOf("@")(email), (atIndex) => Str.slice(atIndex + 1)(email));

const isAllowedEmail = (rawEmail: string, relativePath: string): boolean => {
  const email = Str.toLowerCase(rawEmail);
  if (ALLOWED_EMAILS.has(email)) {
    return true;
  }
  return Option.match(domainOfEmail(email), {
    onNone: () => false,
    onSome: (domain) =>
      ALLOWED_EMAIL_DOMAINS.has(domain) ||
      Arr.some(ALLOWED_EMAIL_DOMAIN_SUFFIXES, (suffix) => Str.endsWith(suffix)(domain)) ||
      (isTestPath(relativePath) &&
        (ALLOWED_TEST_ONLY_EMAILS.has(email) || ALLOWED_TEST_ONLY_DOMAINS.has(domain))),
  });
};

const isEscapedPythonDecorator = (line: string, matchIndex: number, candidate: string): boolean =>
  matchIndex > 0 &&
  Option.getOrElse(Str.charAt(matchIndex - 1)(line), () => "") === "\\" &&
  Str.startsWith("n@")(candidate);

/**
 * A package file name with a version, for example `name@1.2.3-beta.4.patch`. The "domain" must be
 * a full `x.y.z` version, an optional prerelease and a `.patch` or `.tgz` suffix. A real domain
 * has no such suffix, so an address under a version-shaped host stays a finding.
 */
const VERSION_DOMAIN = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?\.(?:patch|tgz)$/u;

const isVersionedPackageToken = (candidate: string): boolean =>
  Option.match(domainOfEmail(candidate), {
    onNone: () => false,
    onSome: (domain) => VERSION_DOMAIN.test(domain),
  });

const scanEmailsInLine = (
  relativePath: string,
  line: string,
  lineNumber: number,
): ReadonlyArray<ContentFinding> =>
  Arr.flatMap(Arr.fromIterable(Str.matchAll(EMAIL_PATTERN)(line)), (match) => {
    const candidate = match[0] ?? "";
    const matchIndex = match.index ?? 0;
    if (
      candidate.length === 0 ||
      isEscapedPythonDecorator(line, matchIndex, candidate) ||
      isAllowedEmail(candidate, relativePath) ||
      isVersionedPackageToken(candidate)
    ) {
      return [];
    }
    return [
      {
        check: "email" as const,
        path: relativePath,
        // The detail names no part of the address: the public CI log shows it.
        detail: `line ${lineNumber}, column ${matchIndex + 1}: non-role e-mail address`,
      },
    ];
  });

/** Scans one line for a numbered `workers.dev` host, an `op:` reference and a non-role e-mail. */
export const scanContentLine = (
  relativePath: string,
  line: string,
  lineNumber: number,
): ReadonlyArray<ContentFinding> => {
  const findings: Array<ContentFinding> = [];
  if (WORKERS_SUBDOMAIN_PATTERN.test(line)) {
    findings.push({
      check: "workers-subdomain",
      path: relativePath,
      detail: `line ${lineNumber}: contains a workers.dev account subdomain`,
    });
  }
  if (OP_REFERENCE_PATTERN.test(line)) {
    findings.push({
      check: "op-reference",
      path: relativePath,
      detail: `line ${lineNumber}: contains a 1Password secret reference`,
    });
  }
  findings.push(...scanEmailsInLine(relativePath, line, lineNumber));
  return findings;
};

/** Scans each line of one text file with `scanContentLine`. */
export const scanContent = (relativePath: string, content: string): ReadonlyArray<ContentFinding> =>
  Arr.flatMap(Str.split("\n")(content), (line, index) =>
    scanContentLine(relativePath, line, index + 1),
  );
