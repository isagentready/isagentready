/**
 * The header checkpoints of `SecurityChecker`: 5.1 HTTPS, 5.3 HSTS, 5.4 CSP,
 * 5.5 X-Content-Type-Options, 5.6 frame protection and 5.9 Referrer-Policy.
 *
 * Each header value comes from the scanned site. The parsers follow the
 * Elixir rules exactly, also for malformed values.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type { FetchResultSummary } from "../../checker.ts";
import type { Checkpoint, CheckpointReference } from "../../checkpoint.ts";
import { downcase, trim, upcase } from "../../elixir.ts";
import type { Headers } from "../../fetcher.ts";
import { type Message, detailsOf, message } from "../../messages.ts";
import { asciiSpace } from "../../regex.ts";
import { limitText } from "../../site-values.ts";

/** An integer from a site for `observed`: a number while it is exact, else its digits as a name. */
const boundedInteger = (value: bigint): number | string =>
  value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : limitText(value.toString(), "name");
import { points } from "./definitions.ts";

/** `Map.get(headers, name)`: an own header value, or `undefined`. */
export const headerValue = (headers: Headers, name: string): string | undefined =>
  Option.getOrUndefined(Rec.get(headers, name));

// ── 5.1 HTTPS ─────────────────────────────────────────────────────────────

const httpsWhy =
  "HTTPS is the baseline for secure communication. AI agents and crawlers refuse to interact with insecure sites, and browsers mark HTTP sites as unsafe.";

const httpsReferences: ReadonlyArray<CheckpointReference> = [
  { title: "Let's Encrypt", url: "https://letsencrypt.org/" },
  { title: "Why HTTPS Matters", url: "https://web.dev/articles/why-https-matters" },
];

const certbotExample = (domain: string): string =>
  `# Install and run Certbot (Let's Encrypt)
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d ${domain} -d www.${domain}

# Auto-renew (added automatically by certbot)
sudo certbot renew --dry-run`;

/** 5.1 HTTPS (10 points). */
export const checkHttps = (fetchResult: FetchResultSummary, domain: string): Checkpoint => {
  const https = Str.startsWith(fetchResult.final_url, "https://");
  if (https && fetchResult.ssl_valid) {
    return {
      id: "5.1",
      name: "HTTPS",
      status: "pass",
      score: points.https.max,
      max_score: points.https.max,
      details: "Site is served over HTTPS with a valid SSL certificate.",
      recommendation: null,
      why: httpsWhy,
      code_example: null,
      references: httpsReferences,
    };
  }
  // The scanner derives `ssl_valid` from the final URL, so this branch is
  // unreachable today, as in Elixir. It stays for a future TLS check.
  if (https) {
    return {
      id: "5.1",
      name: "HTTPS",
      status: "partial",
      score: points.https.invalidCertificate,
      max_score: points.https.max,
      reason_code: "https_certificate_invalid",
      observed: { https: true, ssl_valid: false },
      details: "HTTPS is active but the certificate is invalid (expired or self-signed).",
      recommendation: "Renew your SSL certificate. Use Let's Encrypt for free certificates.",
      why: httpsWhy,
      code_example: certbotExample(domain),
      references: httpsReferences,
    };
  }
  return {
    id: "5.1",
    name: "HTTPS",
    status: "fail",
    score: 0,
    max_score: points.https.max,
    reason_code: "https_missing",
    observed: { https: false },
    details: "Site is not served over HTTPS.",
    recommendation:
      "Enable HTTPS with a valid SSL certificate. Use Let's Encrypt for free certificates.",
    why: httpsWhy,
    code_example: certbotExample(domain),
    references: httpsReferences,
  };
};

// ── 5.3 HSTS ──────────────────────────────────────────────────────────────

const hstsWhy =
  "HSTS prevents protocol downgrade attacks by telling browsers to always use HTTPS. After the first HTTPS response, clients that support HSTS skip insecure connections to the site. Only the HSTS preload list also protects the first visit.";

const hstsReferences: ReadonlyArray<CheckpointReference> = [
  {
    title: "MDN: Strict-Transport-Security",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Strict-Transport-Security",
  },
  { title: "HSTS Preload List", url: "https://hstspreload.org/" },
];

const hstsCodeExample = `# A domain on the HSTS preload list also keeps "; preload".

# Nginx
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

# Apache (.htaccess)
Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"`;

// `max-age\s*=\s*(\d+)` with the `i` flag. Each start is the literal `max-age`: linear.
const maxAgePattern = new RegExp(`max-age${asciiSpace}*=${asciiSpace}*([0-9]+)`, "i");

/**
 * `parse_hsts_max_age/1`: the digits of the first `max-age` directive, as an
 * arbitrary-precision integer (`String.to_integer/1`), or 0.
 */
export const parseHstsMaxAge = (value: string): bigint => {
  const digits = maxAgePattern.exec(value)?.[1];
  return digits === undefined ? 0n : BigInt(digits);
};

/** 5.3 HSTS (20 points). */
export const checkHsts = (headers: Headers): Checkpoint => {
  const value = headerValue(headers, "strict-transport-security");
  if (value === undefined) {
    return {
      id: "5.3",
      name: "HSTS header",
      status: "fail",
      score: 0,
      max_score: points.hsts.max,
      reason_code: "hsts_missing",
      observed: {},
      details:
        "Strict-Transport-Security header is not set. Note: sites on the HSTS preload list may not send this header but are still protected via browser preloading.",
      recommendation:
        "Add the Strict-Transport-Security header with max-age=31536000 (1 year) and includeSubDomains. Check that each subdomain serves HTTPS before you add includeSubDomains. If your domain is on the HSTS preload list (hstspreload.org), also keep the preload directive: without it, the list can remove your domain.",
      why: hstsWhy,
      code_example: hstsCodeExample,
      references: hstsReferences,
    };
  }
  const maxAge = parseHstsMaxAge(value);
  const includeSubdomains = Str.includes(downcase(value), "includesubdomains");
  const bindings = { max_age: limitText(maxAge.toString(), "name") };
  if (maxAge >= points.hsts.minMaxAge && includeSubdomains) {
    return {
      id: "5.3",
      name: "HSTS header",
      status: "pass",
      score: points.hsts.max,
      max_score: points.hsts.max,
      details: "HSTS active with max-age=%{max_age} and includeSubDomains.",
      details_bindings: bindings,
      recommendation: null,
      why: hstsWhy,
      code_example: null,
      references: hstsReferences,
    };
  }
  if (maxAge >= points.hsts.minMaxAge) {
    return {
      id: "5.3",
      name: "HSTS header",
      status: "partial",
      score: points.hsts.withoutSubdomains,
      max_score: points.hsts.max,
      reason_code: "hsts_subdomains_missing",
      observed: { max_age: boundedInteger(maxAge), include_subdomains: false },
      details:
        "HSTS active with max-age=%{max_age}. If you serve content on subdomains, consider adding includeSubDomains.",
      details_bindings: bindings,
      recommendation:
        "If your site uses subdomains, adding includeSubDomains ensures they are also protected by HSTS.",
      why: hstsWhy,
      code_example: hstsCodeExample,
      references: hstsReferences,
    };
  }
  if (maxAge > 0n) {
    return {
      id: "5.3",
      name: "HSTS header",
      status: "partial",
      score: points.hsts.shortMaxAge,
      max_score: points.hsts.max,
      reason_code: "hsts_max_age_short",
      observed: { max_age: boundedInteger(maxAge), include_subdomains: includeSubdomains },
      details: "HSTS active but max-age=%{max_age} is too short (minimum: 31536000 / 1 year).",
      details_bindings: bindings,
      recommendation:
        "Increase max-age to at least 31536000 (1 year):\nStrict-Transport-Security: max-age=31536000; includeSubDomains",
      why: hstsWhy,
      code_example: hstsCodeExample,
      references: hstsReferences,
    };
  }
  return {
    id: "5.3",
    name: "HSTS header",
    status: "fail",
    score: 0,
    max_score: points.hsts.max,
    reason_code: "hsts_max_age_invalid",
    observed: { value: limitText(value, "description") },
    details: "HSTS header present but max-age is 0 or invalid.",
    recommendation:
      "Set a valid max-age:\nStrict-Transport-Security: max-age=31536000; includeSubDomains",
    why: hstsWhy,
    code_example: hstsCodeExample,
    references: hstsReferences,
  };
};

// ── 5.4 Content-Security-Policy ───────────────────────────────────────────

const cspWhy =
  "Content-Security-Policy prevents XSS and injection attacks. For AI agents that interact with your site, CSP ensures the page content hasn't been tampered with by malicious scripts.";

const cspReferences: ReadonlyArray<CheckpointReference> = [
  {
    title: "MDN: Content Security Policy",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP",
  },
  {
    title: "OWASP CSP Cheat Sheet",
    url: "https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html",
  },
];

const cspCodeExample = `# Nginx
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'" always;

# Apache (.htaccess)
Header always set Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'"`;

const trivialCspDirectives = ["upgrade-insecure-requests", "block-all-mixed-content"];

const isTrivialCspDirective = (directive: string): boolean =>
  directive === "" ||
  Arr.some(trivialCspDirectives, (trivial) => Str.startsWith(directive, trivial));

/** `csp_has_meaningful_directives?/1`: one directive that is not empty and not a mixed-content directive. */
export const cspHasMeaningfulDirectives = (value: string): boolean =>
  Arr.some(Str.split(downcase(value), ";"), (directive) => !isTrivialCspDirective(trim(directive)));

/** 5.4 Content-Security-Policy (15 points). */
export const checkCsp = (headers: Headers): Checkpoint => {
  const value = headerValue(headers, "content-security-policy");
  if (value === undefined) {
    return {
      id: "5.4",
      name: "Content-Security-Policy",
      status: "fail",
      score: 0,
      max_score: points.csp.max,
      reason_code: "csp_missing",
      observed: {},
      details: "Content-Security-Policy header is not set.",
      recommendation:
        "Add a Content-Security-Policy header with directives like default-src, script-src, and style-src.",
      why: cspWhy,
      code_example: cspCodeExample,
      references: cspReferences,
    };
  }
  if (cspHasMeaningfulDirectives(value)) {
    return {
      id: "5.4",
      name: "Content-Security-Policy",
      status: "pass",
      score: points.csp.max,
      max_score: points.csp.max,
      details: "Content-Security-Policy header is set with meaningful directives.",
      recommendation: null,
      why: cspWhy,
      code_example: null,
      references: cspReferences,
    };
  }
  return {
    id: "5.4",
    name: "Content-Security-Policy",
    status: "partial",
    score: points.csp.trivial,
    max_score: points.csp.max,
    reason_code: "csp_trivial",
    observed: { value: limitText(value, "description") },
    details: "CSP header present but contains only trivial directives (%{value}).",
    details_bindings: { value: limitText(value, "description") },
    recommendation:
      "Extend your CSP with restrictive directives:\nContent-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'",
    why: cspWhy,
    code_example: cspCodeExample,
    references: cspReferences,
  };
};

// ── 5.5 X-Content-Type-Options ────────────────────────────────────────────

const xctoWhy =
  "This header prevents MIME type sniffing attacks. It ensures browsers and HTTP clients interpret your content exactly as intended, reducing the risk of content injection.";

const xctoReferences: ReadonlyArray<CheckpointReference> = [
  {
    title: "MDN: X-Content-Type-Options",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-Content-Type-Options",
  },
];

const xctoCodeExample = `# Nginx
add_header X-Content-Type-Options "nosniff" always;

# Apache (.htaccess)
Header always set X-Content-Type-Options "nosniff"`;

/** 5.5 X-Content-Type-Options (5 points). Only the exact value `nosniff` passes. */
export const checkXcto = (headers: Headers): Checkpoint => {
  const value = headerValue(headers, "x-content-type-options");
  if (value === "nosniff") {
    return {
      id: "5.5",
      name: "X-Content-Type-Options",
      status: "pass",
      score: points.contentTypeOptions.max,
      max_score: points.contentTypeOptions.max,
      details: "X-Content-Type-Options is set to 'nosniff'.",
      recommendation: null,
      why: xctoWhy,
      code_example: null,
      references: xctoReferences,
    };
  }
  if (value === undefined) {
    return {
      id: "5.5",
      name: "X-Content-Type-Options",
      status: "fail",
      score: 0,
      max_score: points.contentTypeOptions.max,
      reason_code: "x_content_type_options_missing",
      observed: {},
      details: "X-Content-Type-Options header is not set.",
      recommendation:
        "Add the header X-Content-Type-Options: nosniff to prevent MIME type sniffing.",
      why: xctoWhy,
      code_example: xctoCodeExample,
      references: xctoReferences,
    };
  }
  return {
    id: "5.5",
    name: "X-Content-Type-Options",
    status: "fail",
    score: 0,
    max_score: points.contentTypeOptions.max,
    reason_code: "x_content_type_options_invalid",
    observed: { value: limitText(value, "description") },
    details: "X-Content-Type-Options is set to '%{other}' instead of 'nosniff'.",
    details_bindings: { other: limitText(value, "description") },
    recommendation: "Set X-Content-Type-Options to 'nosniff'.",
    why: xctoWhy,
    code_example: xctoCodeExample,
    references: xctoReferences,
  };
};

// ── 5.6 Frame protection ──────────────────────────────────────────────────

const frameWhy =
  "Frame protection prevents your site from being embedded in malicious iframes (clickjacking). This protects users who interact with your site through AI-suggested links.";

const frameReferences: ReadonlyArray<CheckpointReference> = [
  {
    title: "MDN: X-Frame-Options",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/X-Frame-Options",
  },
  {
    title: "MDN: Content Security Policy",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP",
  },
];

const frameCodeExample = `# Nginx
add_header X-Frame-Options "DENY" always;
# Or via CSP:
add_header Content-Security-Policy "frame-ancestors 'none'" always;

# Apache (.htaccess)
Header always set X-Frame-Options "DENY"
# Or via CSP:
Header always set Content-Security-Policy "frame-ancestors 'none'"`;

const framePass = (details: Message): Checkpoint => ({
  id: "5.6",
  name: "Frame protection",
  status: "pass",
  score: points.frameProtection.max,
  max_score: points.frameProtection.max,
  ...detailsOf(details),
  recommendation: null,
  why: frameWhy,
  code_example: null,
  references: frameReferences,
});

/** 5.6 X-Frame-Options or CSP frame-ancestors (5 points). */
export const checkFrameProtection = (headers: Headers): Checkpoint => {
  const xfo = headerValue(headers, "x-frame-options");
  const csp = headerValue(headers, "content-security-policy");
  const frameAncestors = csp !== undefined && Str.includes(downcase(csp), "frame-ancestors");
  // `String.upcase/1` is Unicode-aware: `ſameorigin` gives `SAMEORIGIN`.
  const xfoValid = xfo !== undefined && (upcase(xfo) === "DENY" || upcase(xfo) === "SAMEORIGIN");
  if (xfoValid && frameAncestors) {
    return framePass(
      message("Both X-Frame-Options (%{xfo}) and CSP frame-ancestors are set.", {
        xfo: limitText(xfo, "description"),
      }),
    );
  }
  if (xfoValid) {
    return framePass(
      message("X-Frame-Options is set to '%{xfo}'.", { xfo: limitText(xfo, "description") }),
    );
  }
  if (frameAncestors) {
    return framePass(message("CSP frame-ancestors directive is set."));
  }
  return {
    id: "5.6",
    name: "Frame protection",
    status: "fail",
    score: 0,
    max_score: points.frameProtection.max,
    reason_code: "frame_protection_missing",
    observed: {},
    details: "No frame protection found (neither X-Frame-Options nor CSP frame-ancestors).",
    recommendation:
      "Add X-Frame-Options: DENY (or SAMEORIGIN) or use CSP frame-ancestors directive.",
    why: frameWhy,
    code_example: frameCodeExample,
    references: frameReferences,
  };
};

// ── 5.9 Referrer-Policy ───────────────────────────────────────────────────

const referrerWhy =
  "Referrer-Policy controls what URL information is shared when users navigate away from your site. A strict policy protects user privacy and prevents leaking sensitive URL parameters.";

const referrerReferences: ReadonlyArray<CheckpointReference> = [
  {
    title: "MDN: Referrer-Policy",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Referrer-Policy",
  },
];

const referrerCodeExample = `# Nginx
add_header Referrer-Policy "strict-origin-when-cross-origin" always;

# Apache (.htaccess)
Header always set Referrer-Policy "strict-origin-when-cross-origin"`;

/** 5.9 Referrer-Policy (10 points). Every value except the exact `unsafe-url` passes. */
export const checkReferrerPolicy = (headers: Headers): Checkpoint => {
  const value = headerValue(headers, "referrer-policy");
  if (value === undefined) {
    return {
      id: "5.9",
      name: "Referrer-Policy",
      status: "fail",
      score: 0,
      max_score: points.referrerPolicy.max,
      reason_code: "referrer_policy_missing",
      observed: {},
      details: "Referrer-Policy header is not set.",
      recommendation:
        "Add a Referrer-Policy header (e.g., strict-origin-when-cross-origin or no-referrer).",
      why: referrerWhy,
      code_example: referrerCodeExample,
      references: referrerReferences,
    };
  }
  if (value === "unsafe-url") {
    return {
      id: "5.9",
      name: "Referrer-Policy",
      status: "fail",
      score: 0,
      max_score: points.referrerPolicy.max,
      reason_code: "referrer_policy_unsafe_url",
      observed: { value: "unsafe-url" },
      details: "Referrer-Policy is set to 'unsafe-url' which leaks full URLs to third parties.",
      recommendation:
        "Change Referrer-Policy from 'unsafe-url' to a safer value like 'strict-origin-when-cross-origin' or 'no-referrer'.",
      why: referrerWhy,
      code_example: referrerCodeExample,
      references: referrerReferences,
    };
  }
  return {
    id: "5.9",
    name: "Referrer-Policy",
    status: "pass",
    score: points.referrerPolicy.max,
    max_score: points.referrerPolicy.max,
    details: "Referrer-Policy is set to '%{value}'.",
    details_bindings: { value: limitText(value, "description") },
    recommendation: null,
    why: referrerWhy,
    code_example: null,
    references: referrerReferences,
  };
};
