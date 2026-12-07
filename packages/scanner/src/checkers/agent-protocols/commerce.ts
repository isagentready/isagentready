/**
 * Port of `AgentProtocols.Commerce`: the storefront heuristic and the
 * commerce checkpoints 4.12 (x402), 4.13 (MPP), 4.14 (UCP), 4.15 (ACP) and
 * 4.16 (AP2). Each checkpoint applies only to a commerce site.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint } from "../../checkpoint.ts";
import { Fetcher } from "../../fetcher.ts";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { asciiSpace } from "../../regex.ts";
import { decodeUtf8 } from "../../utf8.ts";
import { field, isNonEmptyObject } from "./extended-support.ts";
import { hasFormActionPath } from "./markup-scan.ts";
import type { CommerceModule, JsonObject, Probe } from "./module.ts";
import { isNonEmptyString, isValidHttpUrl } from "./support.ts";

// ── Commerce detection ───────────────────────────────────────────────────

const s = asciiSpace;

// Signals of a real commerce site, not a docs page with one JSON-LD Offer
// example or a marketing page with one "checkout" link. A site needs two.
// The JSON-LD patterns have no repetition that overlaps a literal: linear.
// The href patterns start at `href=` and a quote and stop at the next
// quote, so the regions of two starts do not overlap: linear. The form
// patterns use the linear scan of `markup-scan.ts`.
const commerceSignals: ReadonlyArray<(html: string) => boolean> = [
  (html) => new RegExp(`"@type"${s}*:${s}*"Offer"`, "i").test(html),
  (html) => new RegExp(`"@type"${s}*:${s}*"Product"`, "i").test(html),
  (html) => new RegExp(`"@type"${s}*:${s}*"AggregateOffer"`, "i").test(html),
  (html) => new RegExp(`"@type"${s}*:${s}*"PaymentChargeSpecification"`, "i").test(html),
  (html) => hasFormActionPath(html, "cart"),
  (html) => hasFormActionPath(html, "checkout"),
  (html) => /href=["'][^"']*\/cart/i.test(html),
  (html) => /href=["'][^"']*\/checkout/i.test(html),
  (html) => /data-shopify/i.test(html),
];

const commerceSignalThreshold = 2;

/** `Commerce.site?/1`: at least two distinct storefront signals. */
export const isCommerceSite = (html: string): boolean =>
  Arr.filter(commerceSignals, (signal) => signal(html)).length >= commerceSignalThreshold;

const commerceSkip = (id: string, name: string): Checkpoint => ({
  id,
  name,
  status: "skip",
  score: 0,
  max_score: 0,
  details: "Skipped - no commerce signals detected (no schema:Offer or schema:Product).",
  recommendation: null,
  why: null,
  code_example: null,
  references: null,
});

const commerceEvidence = ["commerce"];

/** The points of a commerce checkpoint (4.12 to 4.16) that applies. */
const commercePoints = 5;

// ── 4.12 x402 ────────────────────────────────────────────────────────────

const x402ProbePaths: ReadonlyArray<string> = ["/api", "/api/v1", "/"];
const x402Name = "x402 payments";
const x402Why =
  "The x402 protocol uses HTTP 402 Payment Required responses so agents can negotiate micropayments before consuming a paid API. A commerce site that supports x402 lets agents transact without manual checkout.";
const x402References = [{ title: "x402 protocol", url: "https://www.x402.org" }];

const base64Digits: ReadonlyMap<string, number> = new Map(
  Array.from(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
    (character, index) => [character, index],
  ),
);
const base64Pattern = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * `Base.decode64/1`: padded standard Base64. The unused bits of the last
 * character may be set. `undefined` stands for `:error`.
 */
const decodeBase64 = (value: string): Uint8Array | undefined => {
  if (!base64Pattern.test(value)) {
    return undefined;
  }
  const digits = Arr.map(
    Array.from(Str.replace(value, /=+$/, "")),
    (character) => base64Digits.get(character) ?? 0,
  );
  const bytes: Array<number> = [];
  for (let index = 0; index + 1 < digits.length; index += 4) {
    const [a = 0, b = 0, c, d] = digits.slice(index, index + 4);
    bytes.push(((a << 2) | (b >> 4)) & 255);
    if (c !== undefined) {
      bytes.push(((b << 4) | (c >> 2)) & 255);
    }
    if (c !== undefined && d !== undefined) {
      bytes.push(((c << 6) | d) & 255);
    }
  }
  return Uint8Array.from(bytes);
};

const isPositiveNumber = (value: JsonValue | undefined): boolean =>
  typeof value === "number" && value > 0;

const isValidX402Offer = (offer: JsonValue): boolean =>
  isJsonObject(offer) &&
  Arr.every(["scheme", "network", "amount", "asset", "payTo"], (key) =>
    isNonEmptyString(field(offer, key)),
  ) &&
  isPositiveNumber(field(offer, "maxTimeoutSeconds"));

// Jason decodes `2.0` as a float, and the Elixir pattern `"x402Version" => 2`
// does not match it. The decoded number cannot show the difference, so the
// port reads the raw text. A literal, a space run and a digit run: linear.
const floatVersion = /"x402Version"[ \t\n\r]*:[ \t\n\r]*-?[0-9]+[.eE]/;

const hasFloatVersion = (text: string): boolean => floatVersion.test(text);

/** The JSON value of a Base64 header, or `undefined` when a step fails. */
const decodeChallenge = (value: string | undefined): JsonValue | undefined => {
  const bytes = value === undefined ? undefined : decodeBase64(value);
  const text = bytes === undefined ? undefined : decodeUtf8(bytes);
  const decoded = text === undefined ? undefined : decodeJson(text);
  return decoded !== undefined && Result.isSuccess(decoded) && !hasFloatVersion(text ?? "")
    ? decoded.success
    : undefined;
};

const hasValidResource = (resource: JsonValue | undefined): boolean =>
  isJsonObject(resource) &&
  Rec.has<string, JsonValue>(resource, "url") &&
  isValidHttpUrl(field(resource, "url"));

const hasValidOffers = (accepts: JsonValue | undefined): boolean =>
  isJsonArray(accepts) && accepts.length > 0 && Arr.every(accepts, isValidX402Offer);

/**
 * `decode_payment_required/1`: a Base64 JSON challenge with `x402Version` 2,
 * a resource with a valid HTTP URL and at least one complete offer.
 */
const isValidPaymentRequired = (value: string | undefined): boolean => {
  const challenge = decodeChallenge(value);
  return (
    field(challenge, "x402Version") === 2 &&
    hasValidResource(field(challenge, "resource")) &&
    hasValidOffers(field(challenge, "accepts"))
  );
};

const probeX402Challenge = (baseUrl: string): Probe<string | undefined> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    for (const path of x402ProbePaths) {
      const endpoint = `${baseUrl}${path}`;
      const result = yield* Effect.result(fetcher.fetchText(endpoint));
      if (
        Result.isSuccess(result) &&
        result.success.status === 402 &&
        isValidPaymentRequired(result.success.headers["payment-required"])
      ) {
        return endpoint;
      }
    }
    return undefined;
  });

/** `Commerce.x402/3`: 4.12. */
export const checkX402 = (baseUrl: string, commerce: boolean): Probe<Checkpoint> =>
  commerce
    ? Effect.map(probeX402Challenge(baseUrl), (endpoint): Checkpoint =>
        endpoint === undefined
          ? {
              id: "4.12",
              name: x402Name,
              status: "fail",
              score: 0,
              max_score: commercePoints,
              reason_code: "x402_challenge_missing",
              observed: { paths: [...x402ProbePaths] },
              details:
                "No HTTP 402 Payment Required response observed on /api, /api/v1, or /. Site shows commerce signals but is not x402-capable.",
              recommendation:
                "Return HTTP 402 with an x402 payment challenge for paid API endpoints so agents can complete micropayments.",
              why: x402Why,
              code_example: null,
              references: x402References,
            }
          : {
              id: "4.12",
              name: x402Name,
              status: "pass",
              score: commercePoints,
              max_score: commercePoints,
              details: "%{url} responded with HTTP 402 Payment Required (x402-capable endpoint).",
              details_bindings: { url: endpoint, surface_evidence: commerceEvidence },
              recommendation: null,
              why: x402Why,
              code_example: null,
              references: x402References,
            },
      )
    : Effect.succeed(commerceSkip("4.12", x402Name));

// ── 4.13 MPP ─────────────────────────────────────────────────────────────

const mppOpenapiPath = "/openapi.json";
const mppName = "MPP (x-payment-info)";
const mppWhy =
  "The Merchant Payments Protocol (MPP) extends OpenAPI with x-payment-info on individual operations so agents know which calls are paid and how to settle them.";
const mppReferences = [
  { title: "Merchant Payments Protocol", url: "https://merchantpaymentsprotocol.org" },
];

const hasPaymentInfo = (openapi: JsonObject): boolean => {
  const paths = Rec.has<string, JsonValue>(openapi, "paths") ? field(openapi, "paths") : {};
  return (
    isJsonObject(paths) &&
    Arr.some(Rec.values(paths), (methods) =>
      isJsonObject(methods)
        ? Arr.some(Rec.values(methods), (operation) =>
            isNonEmptyObject(field(operation, "x-payment-info")),
          )
        : false,
    )
  );
};

/** `Commerce.mpp/3`: 4.13. */
export const checkMpp = (baseUrl: string, commerce: boolean): Probe<Checkpoint> =>
  commerce
    ? Effect.gen(function* () {
        const fetcher = yield* Fetcher;
        const endpoint = `${baseUrl}${mppOpenapiPath}`;
        const result = yield* Effect.result(fetcher.fetchJson(endpoint));
        if (Result.isFailure(result) || !isJsonObject(result.success)) {
          return {
            id: "4.13",
            name: mppName,
            status: "fail",
            score: 0,
            max_score: commercePoints,
            reason_code: "mpp_openapi_missing",
            observed: { path: mppOpenapiPath },
            details:
              "No OpenAPI document available at /openapi.json to inspect for x-payment-info.",
            recommendation:
              "Publish an OpenAPI 3.x document and annotate paid operations with x-payment-info.",
            why: mppWhy,
            code_example: null,
            references: mppReferences,
          };
        }
        return hasPaymentInfo(result.success)
          ? {
              id: "4.13",
              name: mppName,
              status: "pass",
              score: commercePoints,
              max_score: commercePoints,
              details:
                "OpenAPI at %{url} includes at least one operation with the x-payment-info MPP extension.",
              details_bindings: { url: endpoint, surface_evidence: commerceEvidence },
              recommendation: null,
              why: mppWhy,
              code_example: null,
              references: mppReferences,
            }
          : {
              id: "4.13",
              name: mppName,
              status: "fail",
              score: 0,
              max_score: commercePoints,
              reason_code: "mpp_payment_info_missing",
              observed: { url: endpoint },
              details: "OpenAPI at %{url} does not declare any x-payment-info operations.",
              details_bindings: { url: endpoint },
              recommendation:
                "Annotate paid operations in your OpenAPI document with the x-payment-info extension per the Merchant Payments Protocol.",
              why: mppWhy,
              code_example: null,
              references: mppReferences,
            };
      })
    : Effect.succeed(commerceSkip("4.13", mppName));

// ── 4.14 UCP and 4.15 ACP ────────────────────────────────────────────────

interface DiscoveryDocument {
  readonly key: "ucp" | "acp";
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly foundDetails: string;
  readonly missingDetails: string;
  readonly recommendation: string;
  readonly why: string;
  readonly references: ReadonlyArray<{ readonly title: string; readonly url: string }>;
  readonly isValid: (json: JsonObject) => boolean;
}

const isNonEmptyList = (value: JsonValue | undefined): boolean =>
  isJsonArray(value) && value.length > 0;

const ucpDocument: DiscoveryDocument = {
  key: "ucp",
  id: "4.14",
  name: "UCP (.well-known/ucp)",
  path: "/.well-known/ucp",
  foundDetails: "Found valid UCP profile at %{url}.",
  missingDetails: "No UCP profile found at /.well-known/ucp.",
  recommendation:
    "Serve a Universal Commerce Profile at /.well-known/ucp describing your commerce capabilities.",
  why: "Universal Commerce Profile (UCP) at /.well-known/ucp publishes a machine-readable profile of a merchant's commerce capabilities so agents can negotiate purchases.",
  references: [{ title: "Universal Commerce Profile", url: "https://universalcommerce.org" }],
  isValid: (json) =>
    isNonEmptyString(field(json, "version")) && isNonEmptyList(field(json, "capabilities")),
};

const acpDocument: DiscoveryDocument = {
  key: "acp",
  id: "4.15",
  name: "ACP (.well-known/acp.json)",
  path: "/.well-known/acp.json",
  foundDetails: "Found valid ACP discovery document at %{url}.",
  missingDetails: "No ACP discovery document found at /.well-known/acp.json.",
  recommendation: "Serve an Agentic Commerce Protocol discovery document at /.well-known/acp.json.",
  why: "Agentic Commerce Protocol (ACP) discovery document at /.well-known/acp.json advertises commerce endpoints, supported flows, and capabilities for autonomous agents.",
  references: [{ title: "Agentic Commerce Protocol", url: "https://agenticcommerce.org" }],
  isValid: (json) =>
    isNonEmptyList(field(json, "flows")) && isJsonObject(field(json, "capabilities")),
};

const checkDiscoveryDocument = (
  document: DiscoveryDocument,
  baseUrl: string,
  commerce: boolean,
): Probe<Checkpoint> =>
  commerce
    ? Effect.gen(function* () {
        const fetcher = yield* Fetcher;
        const url = `${baseUrl}${document.path}`;
        const result = yield* Effect.result(fetcher.fetchJson(url));
        const valid =
          Result.isSuccess(result) &&
          isJsonObject(result.success) &&
          document.isValid(result.success);
        return valid
          ? {
              id: document.id,
              name: document.name,
              status: "pass",
              score: commercePoints,
              max_score: commercePoints,
              details: document.foundDetails,
              details_bindings: { url, surface_evidence: commerceEvidence },
              recommendation: null,
              why: document.why,
              code_example: null,
              references: [...document.references],
            }
          : {
              id: document.id,
              name: document.name,
              status: "fail",
              score: 0,
              max_score: commercePoints,
              reason_code: `${document.key}_manifest_missing`,
              observed: { url },
              details: document.missingDetails,
              recommendation: document.recommendation,
              why: document.why,
              code_example: null,
              references: [...document.references],
            };
      })
    : Effect.succeed(commerceSkip(document.id, document.name));

/** `Commerce.ucp/3`: 4.14. */
export const checkUcp = (baseUrl: string, commerce: boolean): Probe<Checkpoint> =>
  checkDiscoveryDocument(ucpDocument, baseUrl, commerce);

/** `Commerce.acp/3`: 4.15. */
export const checkAcp = (baseUrl: string, commerce: boolean): Probe<Checkpoint> =>
  checkDiscoveryDocument(acpDocument, baseUrl, commerce);

// ── 4.16 AP2 ─────────────────────────────────────────────────────────────

const ap2Name = "AP2 (A2A payments capability)";
const ap2Extension = "https://google.github.io/A2A/extensions/ap2";
const ap2Why =
  "Agent Payments Protocol (AP2) declares payment capability via the A2A Agent Card. The canonical encoding is an entry in the `extensions` array whose `uri` references AP2; agents inspect this array to know your service can transact.";
const ap2References = [
  { title: "Google A2A Protocol", url: "https://a2a-protocol.org/latest/specification/" },
  {
    title: "AP2 Agent Payments Protocol",
    url: "https://github.com/google/A2A/blob/main/docs/payments.md",
  },
];
const ap2CodeExample =
  '{\n  "name": "My Agent",\n  "extensions": [\n    {\n      "uri": "https://google.github.io/A2A/extensions/ap2",\n      "description": "Supports Agent Payments Protocol",\n      "required": false\n    }\n  ]\n}';

/** `String.trim_trailing(uri, "/")`: removes every trailing slash. */
const trimTrailingSlashes = (value: string): string => Str.replace(value, /\/+$/, "");

const referenceAp2 = "https://github.com/google-agentic-commerce/ap2/v1";
const capabilityExample = `{"capabilities":{"extensions":[{"uri":"${referenceAp2}"}]}}`;
const hasAp2Extension = (extensions: JsonValue | undefined, reference: string): boolean => {
  return (
    isJsonArray(extensions) &&
    Arr.some(extensions, (extension) => {
      const uri = field(extension, "uri");
      return typeof uri === "string" && trimTrailingSlashes(uri) === reference;
    })
  );
};

const hasPaymentsKey = (card: JsonObject): boolean => {
  const capabilities = Rec.has<string, JsonValue>(card, "capabilities")
    ? field(card, "capabilities")
    : {};
  return (
    isJsonObject(capabilities) &&
    (field(capabilities, "payments") === true || field(capabilities, "ap2") === true)
  );
};

const ap2Guidance = {
  capabilities: {
    why: "An agent can read the AP2 extension to discover payment support.",
    example: capabilityExample,
    legacy: "The agent card declares AP2 in the legacy extensions field.",
    upgrade: "Add the AP2 reference URI to capabilities.extensions in the agent card.",
    missing: "Add the AP2 reference URI to capabilities.extensions in the agent card.",
  },
  legacy: {
    why: ap2Why,
    example: ap2CodeExample,
    legacy: "A2A Agent Card declares AP2 via an `extensions[]` entry (canonical encoding).",
    upgrade:
      "For full spec compliance, declare AP2 via an `extensions[]` entry with `uri` pointing at the AP2 spec.",
    missing:
      "Add an `extensions[]` entry on the A2A Agent Card with `uri` pointing at the AP2 spec (e.g. https://google.github.io/A2A/extensions/ap2).",
  },
} as const;

/** `Commerce.ap2/2`: 4.16 from the Agent Card of 4.3. */
export const checkAp2 = (
  card: JsonObject | null,
  commerce: boolean,
  rule: "legacy" | "capabilities" = "legacy",
): Checkpoint => {
  const { why, example, legacy, upgrade, missing } = ap2Guidance[rule];
  if (!commerce) {
    return commerceSkip("4.16", ap2Name);
  }
  const nested =
    rule === "capabilities" &&
    hasAp2Extension(field(field(card, "capabilities"), "extensions"), referenceAp2);
  if (nested || hasAp2Extension(field(card, "extensions"), ap2Extension)) {
    return {
      id: "4.16",
      name: ap2Name,
      status: "pass",
      score: commercePoints,
      max_score: commercePoints,
      details: nested ? "The agent card declares AP2 in capabilities.extensions." : legacy,
      details_bindings: { surface_evidence: commerceEvidence },
      recommendation: null,
      why,
      code_example: null,
      references: ap2References,
    };
  }
  if (card !== null && hasPaymentsKey(card)) {
    return {
      id: "4.16",
      name: ap2Name,
      status: "pass",
      score: commercePoints,
      max_score: commercePoints,
      details:
        "A2A Agent Card declares a payments or ap2 capability key (non-canonical, but accepted).",
      recommendation: upgrade,
      why,
      code_example: example,
      references: ap2References,
    };
  }
  return {
    id: "4.16",
    name: ap2Name,
    status: "fail",
    score: 0,
    max_score: commercePoints,
    reason_code: "ap2_extension_missing",
    observed: { agent_card_found: card !== null },
    details:
      "A2A Agent Card does not declare AP2 (no `extensions[]` entry whose uri references AP2, and no payments or ap2 capability key).",
    recommendation: missing,
    why,
    code_example: example,
    references: ap2References,
  };
};

/** The commerce module of the composition. */
export const commerce: CommerceModule = {
  isSite: isCommerceSite,
  x402: checkX402,
  mpp: checkMpp,
  ucp: checkUcp,
  acp: checkAcp,
  ap2: checkAp2,
};
