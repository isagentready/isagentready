/**
 * The conditional auth checkpoints: 5.12 OAuth Discovery, 5.13 OAuth
 * Protected Resource and 5.14 Agent Auth Readiness.
 *
 * The checker always probes the well-known documents. A checkpoint skips
 * with a maximum of 0 only when it finds no document and the page shows no
 * authentication signal, so a content site is not penalized.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { type Checkpoint, type CheckpointStatus, reasonCode } from "../../checkpoint.ts";
import { downcase, upcase } from "../../elixir.ts";
import { Fetcher, type FetcherShape, type Headers, type TextResult } from "../../fetcher.ts";
import { type JsonValue, isJsonArray, isJsonObject } from "../../json.ts";
import { asciiNonSpace, asciiSpace } from "../../regex.ts";
import { type DocumentedApiKey, documentedApiKey, isValidAuthMd } from "./auth-docs.ts";
import { limitText } from "../../site-values.ts";
import { points } from "./definitions.ts";
import { headerValue } from "./headers.ts";
import { isValidHttpUrl, isValidUrlList } from "./urls.ts";

type JsonObject = Readonly<Record<string, JsonValue>>;

const jsonGet = (doc: JsonObject, key: string): JsonValue | undefined =>
  Option.getOrUndefined(Rec.get(doc, key));

const oauthPaths = ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"];

/** `{:ok, doc} when is_map(doc) and map_size(doc) > 0`. */
const nonEmptyObject = (value: Result.Result<JsonValue, unknown>): JsonObject | undefined =>
  Result.isSuccess(value) && isJsonObject(value.success) && Rec.size(value.success) > 0
    ? value.success
    : undefined;

/**
 * The JSON objects that count as an auth document: any object that is not
 * empty, or only an object with a URL in a field of the standard. A site can answer an
 * unknown path with other JSON, for example the data of its homepage.
 */
export interface AuthDocumentRule {
  readonly oauth: (doc: JsonObject) => boolean;
  readonly resource: (doc: JsonObject) => boolean;
}

export const anyAuthDocument: AuthDocumentRule = { oauth: () => true, resource: () => true };

export const standardAuthDocument: AuthDocumentRule = {
  oauth: (doc) => Arr.some(oauthRequiredKeys, (key) => isValidHttpUrl(jsonGet(doc, key))),
  resource: (doc) => isValidHttpUrl(jsonGet(doc, "resource")),
};

const acceptedBy =
  (accepts: (doc: JsonObject) => boolean) =>
  (doc: JsonObject | undefined): JsonObject | undefined =>
    doc !== undefined && accepts(doc) ? doc : undefined;

interface OauthDocument {
  readonly doc: JsonObject;
  readonly endpoint: string;
}

/** `fetch_first_oauth_json/3`: the first non-empty JSON object of the two discovery paths. */
const fetchFirstOauthJson = (
  fetcher: FetcherShape,
  baseUrl: string,
  rule: AuthDocumentRule,
): Effect.Effect<OauthDocument | undefined> =>
  Effect.gen(function* () {
    for (const path of oauthPaths) {
      const endpoint = `${baseUrl}${path}`;
      const doc = acceptedBy(rule.oauth)(
        nonEmptyObject(yield* Effect.result(fetcher.fetchJson(endpoint))),
      );
      if (doc !== undefined) {
        return { doc, endpoint };
      }
    }
    return undefined;
  });

const fetchProtectedResource = (
  fetcher: FetcherShape,
  baseUrl: string,
  rule: AuthDocumentRule,
): Effect.Effect<JsonObject | undefined> =>
  Effect.map(
    Effect.result(fetcher.fetchJson(`${baseUrl}/.well-known/oauth-protected-resource`)),
    (result) => acceptedBy(rule.resource)(nonEmptyObject(result)),
  );

const authSkip = (id: string, name: string): Checkpoint => ({
  id,
  name,
  status: "skip",
  score: 0,
  max_score: 0,
  details: "No authentication signals detected (skipped).",
  recommendation: null,
  why: null,
  code_example: null,
  references: null,
});

// ── 5.12 OAuth Discovery ──────────────────────────────────────────────────

const oauthWhy =
  "OAuth/OIDC discovery (RFC 8414, OpenID Connect Discovery 1.0) lets agents authenticate with your APIs without out-of-band setup. Cloudflare's isitagentready.com requires this for Level 4-5 readiness.";

const rfc8414 = {
  title: "RFC 8414: OAuth 2.0 Authorization Server Metadata",
  url: "https://datatracker.ietf.org/doc/html/rfc8414",
};

const oauthReferences = [
  rfc8414,
  {
    title: "OpenID Connect Discovery 1.0",
    url: "https://openid.net/specs/openid-connect-discovery-1_0.html",
  },
];

const oauthCodeExample = `# Serve OAuth 2.0 Authorization Server Metadata at:
# https://example.com/.well-known/oauth-authorization-server
{
  "issuer": "https://example.com",
  "authorization_endpoint": "https://example.com/oauth/authorize",
  "token_endpoint": "https://example.com/oauth/token",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"]
}`;

const oauthRequiredKeys = ["issuer", "authorization_endpoint", "token_endpoint"];

/** 5.12 OAuth Discovery (10 points). */
export const oauthDiscovery = (
  found: OauthDocument | undefined,
  authSignals: boolean,
): Checkpoint => {
  if (found !== undefined) {
    const missing = Arr.filter(
      oauthRequiredKeys,
      (key) => !isValidHttpUrl(jsonGet(found.doc, key)),
    );
    if (missing.length === 0) {
      return {
        id: "5.12",
        name: "OAuth Discovery",
        status: "pass",
        score: points.oauthDiscovery.max,
        max_score: points.oauthDiscovery.max,
        details: "Valid OAuth/OIDC discovery document found at %{endpoint}.",
        details_bindings: {
          endpoint: limitText(found.endpoint, "url"),
          surface_evidence: ["auth"],
        },
        recommendation: null,
        why: oauthWhy,
        code_example: null,
        references: oauthReferences,
      };
    }
    const joined = Arr.join(missing, ", ");
    return {
      id: "5.12",
      name: "OAuth Discovery",
      status: "partial",
      score: points.oauthDiscovery.incomplete,
      max_score: points.oauthDiscovery.max,
      reason_code: "oauth_discovery_incomplete",
      observed: { url: limitText(found.endpoint, "url"), missing },
      details:
        "OAuth/OIDC discovery document found at %{endpoint} but missing required keys: %{missing}.",
      details_bindings: { endpoint: limitText(found.endpoint, "url"), missing: joined },
      // The Elixir checker interpolates the fixed key names into the message id.
      recommendation: `Add the missing keys (${joined}) to your discovery document.`,
      why: oauthWhy,
      code_example: oauthCodeExample,
      references: oauthReferences,
    };
  }
  if (authSignals) {
    return {
      id: "5.12",
      name: "OAuth Discovery",
      status: "fail",
      score: 0,
      max_score: points.oauthDiscovery.max,
      reason_code: "oauth_discovery_missing",
      observed: { paths: oauthPaths },
      details:
        "No OAuth/OIDC discovery document found at /.well-known/oauth-authorization-server or /.well-known/openid-configuration.",
      recommendation:
        "Publish an OAuth 2.0 Authorization Server Metadata document at /.well-known/oauth-authorization-server so agents can discover your auth endpoints.",
      why: oauthWhy,
      code_example: oauthCodeExample,
      references: oauthReferences,
    };
  }
  return authSkip("5.12", "OAuth Discovery");
};

// ── 5.13 OAuth Protected Resource ─────────────────────────────────────────

const oprWhy =
  "OAuth Protected Resource Metadata (RFC 9728) tells agents which authorization servers issue tokens for your APIs. Cloudflare's isitagentready.com checks this as part of Level 5 readiness.";

const rfc9728 = {
  title: "RFC 9728: OAuth 2.0 Protected Resource Metadata",
  url: "https://datatracker.ietf.org/doc/html/rfc9728",
};

const oprCodeExample = `# Serve OAuth Protected Resource Metadata at:
# https://example.com/.well-known/oauth-protected-resource
{
  "resource": "https://api.example.com",
  "authorization_servers": ["https://example.com"],
  "bearer_methods_supported": ["header"]
}`;

// `^\s*(Basic|Bearer|Digest)\s+\S+` with the `i` flag. Anchored: linear.
const authChallenge = new RegExp(
  `^${asciiSpace}*(Basic|Bearer|Digest)${asciiSpace}+${asciiNonSpace}+`,
  "i",
);

/** `real_auth_challenge?/1`. */
const isRealAuthChallenge = (value: string | undefined): boolean =>
  value !== undefined && authChallenge.test(value);

/** 5.13 OAuth Protected Resource (10 points). */
export const oauthProtectedResource = (
  doc: JsonObject | undefined,
  headers: Headers,
  authSignals: boolean,
): Checkpoint => {
  const wwwAuthenticate = headerValue(headers, "www-authenticate");
  if (doc !== undefined) {
    const missing = [
      ...(isValidHttpUrl(jsonGet(doc, "resource")) ? [] : ["resource"]),
      ...(isValidUrlList(jsonGet(doc, "authorization_servers")) ? [] : ["authorization_servers"]),
    ];
    if (missing.length === 0) {
      return {
        id: "5.13",
        name: "OAuth Protected Resource",
        status: "pass",
        score: points.protectedResource.max,
        max_score: points.protectedResource.max,
        details:
          "Valid OAuth Protected Resource Metadata found at /.well-known/oauth-protected-resource.",
        details_bindings: { surface_evidence: ["auth"] },
        recommendation: null,
        why: oprWhy,
        code_example: null,
        references: [rfc9728],
      };
    }
    const joined = Arr.join(missing, ", ");
    return {
      id: "5.13",
      name: "OAuth Protected Resource",
      status: "partial",
      score: points.protectedResource.incomplete,
      max_score: points.protectedResource.max,
      reason_code: "oauth_protected_resource_incomplete",
      observed: { missing },
      details: "OAuth Protected Resource Metadata found but missing required keys: %{missing}.",
      details_bindings: { missing: joined },
      recommendation: `Add the missing keys (${joined}) to your protected resource metadata.`,
      why: oprWhy,
      code_example: oprCodeExample,
      references: [rfc9728],
    };
  }
  if (wwwAuthenticate !== undefined && isRealAuthChallenge(wwwAuthenticate)) {
    return {
      id: "5.13",
      name: "OAuth Protected Resource",
      status: "pass",
      score: points.protectedResource.max,
      max_score: points.protectedResource.max,
      details: "WWW-Authenticate header present on homepage: %{value}.",
      details_bindings: {
        value: limitText(wwwAuthenticate, "description"),
        surface_evidence: ["auth"],
      },
      recommendation: null,
      why: oprWhy,
      code_example: null,
      references: [rfc9728],
    };
  }
  if (authSignals) {
    return {
      id: "5.13",
      name: "OAuth Protected Resource",
      status: "fail",
      score: 0,
      max_score: points.protectedResource.max,
      reason_code: "oauth_protected_resource_missing",
      observed: {},
      details:
        "No OAuth Protected Resource Metadata found at /.well-known/oauth-protected-resource and no WWW-Authenticate header on the homepage.",
      recommendation:
        "Publish OAuth Protected Resource Metadata at /.well-known/oauth-protected-resource describing which authorization servers issue tokens for your APIs.",
      why: oprWhy,
      code_example: oprCodeExample,
      references: [rfc9728],
    };
  }
  return authSkip("5.13", "OAuth Protected Resource");
};

// ── 5.14 Agent Auth Readiness ─────────────────────────────────────────────

const credentialsWhy =
  "Agents need a documented way to obtain credentials and select permissions for the task.";

/**
 * `to_string/1` of a JSON value for `String.upcase/1`. A list is chardata:
 * strings and code points, also nested. `to_string/1` raises for an object
 * and for a list with any other element, so the Elixir checker crashes. The
 * port treats these values as no match.
 */
const elixirToString = (value: JsonValue): string | undefined => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  if (typeof value === "boolean") {
    return String(value);
  }
  if (value === null) {
    return "";
  }
  return isJsonArray(value) ? chardata(value) : undefined;
};

/** A code point that `List.to_string/1` accepts. */
const isCodePoint = (item: JsonValue): item is number =>
  typeof item === "number" &&
  Number.isInteger(item) &&
  item >= 0 &&
  item <= 0x10ffff &&
  (item < 0xd800 || item > 0xdfff);

/** A string or a code point of chardata, or `undefined` for any other value. */
const chardataScalar = (item: JsonValue): string | undefined => {
  if (typeof item === "string") {
    return item;
  }
  return isCodePoint(item) ? String.fromCodePoint(item) : undefined;
};

interface ChardataFrame {
  readonly items: ReadonlyArray<JsonValue>;
  index: number;
}

/**
 * `List.to_string/1` of chardata, or `undefined` where Elixir raises. The
 * list comes from a scanned site, so the walk uses an explicit stack and
 * no recursion: a deep list cannot exhaust the call stack.
 */
const chardata = (items: ReadonlyArray<JsonValue>): string | undefined => {
  let result = "";
  const stack: Array<ChardataFrame> = [{ items, index: 0 }];
  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    const item = frame.items[frame.index];
    frame.index += 1;
    if (item === undefined) {
      stack.pop();
    } else if (isJsonArray(item)) {
      stack.push({ items: item, index: 0 });
    } else {
      const part = chardataScalar(item);
      if (part === undefined) {
        return undefined;
      }
      result += part;
    }
  }
  return result;
};

const listValue = (
  doc: JsonObject | undefined,
  key: string,
): ReadonlyArray<JsonValue> | undefined => {
  if (doc === undefined) {
    return undefined;
  }
  // `Map.get(doc, key, [])`: an absent key is an empty list, a `null` value is not a list.
  const value = Rec.has(doc, key) ? jsonGet(doc, key) : [];
  return isJsonArray(value) ? value : undefined;
};

const pkceS256Supported = (doc: JsonObject | undefined): boolean =>
  Arr.some(listValue(doc, "code_challenge_methods_supported") ?? [], (method) => {
    const text = elixirToString(method);
    return text !== undefined && upcase(text) === "S256";
  });

const nonEmptyList = (doc: JsonObject | undefined, key: string): boolean => {
  const value = doc === undefined ? undefined : jsonGet(doc, key);
  return isJsonArray(value) && value.length > 0;
};

const scopesDeclared = (oauth: JsonObject | undefined, resource: JsonObject | undefined): boolean =>
  nonEmptyList(oauth, "scopes_supported") || nonEmptyList(resource, "scopes_supported");

const protectedResourceReady = (
  doc: JsonObject | undefined,
  wwwAuthenticate: string | undefined,
): boolean =>
  (doc !== undefined && Rec.has(doc, "resource") && Rec.has(doc, "authorization_servers")) ||
  (wwwAuthenticate !== undefined && Str.includes(downcase(wwwAuthenticate), "bearer"));

const agentSafeGrants = (doc: JsonObject | undefined): boolean =>
  Arr.some(
    listValue(doc, "grant_types_supported") ?? [],
    (grant) => grant === "authorization_code" || grant === "device_code",
  );

const apiKeyCheckpoint = (apiKey: DocumentedApiKey): Checkpoint => ({
  id: "5.14",
  name: "Agent Auth Readiness",
  status: apiKey.complete ? "pass" : "partial",
  score: apiKey.complete ? points.agentAuth.max : points.agentAuth.apiKeyWithoutScopes,
  max_score: points.agentAuth.max,
  reason_code: apiKey.complete ? null : "agent_api_key_scopes_missing",
  observed: {
    self_serve_key_documented: apiKey.self_serve,
    scopes_documented: apiKey.scopes,
  },
  details:
    "Auth documentation describes self-serve API-key creation (named scopes: %{scopes}). Authentication was not attempted.",
  details_bindings: { surface_evidence: ["auth"], scopes: String(apiKey.scopes) },
  evidence: {
    auth_method: "documented_self_serve_api_key",
    auth_flow_completed: false,
    task_success: "unknown",
    verification_scope: "documentation_only",
  },
  recommendation: apiKey.complete
    ? null
    : "Document the available API-key scopes and what each scope permits.",
  why: credentialsWhy,
  code_example: null,
  references: [{ title: "agentready.org AR-ACT-01", url: "https://www.agentready.org/#act" }],
});

interface ReadinessInput {
  readonly oauth: JsonObject | undefined;
  readonly resource: JsonObject | undefined;
  readonly authMd: TextResult | undefined;
  readonly headers: Headers;
  readonly authSignals: boolean;
  readonly baseUrl: string;
}

/** The points of 5.14 for the OAuth path, in the order of the Elixir issues. */
const readinessRules: ReadonlyArray<
  readonly [number, string, (input: ReadinessInput, wwwAuthenticate: string | undefined) => boolean]
> = [
  [points.agentAuth.pkce, "missing PKCE S256 support", (input) => pkceS256Supported(input.oauth)],
  [
    points.agentAuth.scopes,
    "missing scoped permissions metadata",
    (input) => scopesDeclared(input.oauth, input.resource),
  ],
  [
    points.agentAuth.protectedResource,
    "missing protected-resource metadata or WWW-Authenticate hint",
    (input, wwwAuthenticate) => protectedResourceReady(input.resource, wwwAuthenticate),
  ],
  [points.agentAuth.authDoc, "missing valid auth.md", (input) => isValidAuthMd(input.authMd)],
  [
    points.agentAuth.agentSafeGrants,
    "missing agent-safe OAuth grant declaration",
    (input) => agentSafeGrants(input.oauth),
  ],
];

const readinessStatus = (score: number): CheckpointStatus =>
  score >= points.agentAuth.passAt ? "pass" : score > 0 ? "partial" : "fail";

/** 5.14 on the OAuth path: the points of the metadata and auth.md rules. */
const oauthReadiness = (input: ReadinessInput, wwwAuthenticate: string | undefined): Checkpoint => {
  const results = Arr.map(readinessRules, ([points, issue, passes]) =>
    passes(input, wwwAuthenticate) ? { points, issue: undefined } : { points: 0, issue },
  );
  const score = Arr.reduce(results, 0, (sum, result) => sum + result.points);
  // `maybe_auth_issue/3` prepends, so `observed.issues` is in reverse order and the details text is not.
  const issues = Arr.flatMap(results, (result) =>
    result.issue === undefined ? [] : [result.issue],
  );
  const status = readinessStatus(score);
  return {
    id: "5.14",
    name: "Agent Auth Readiness",
    status,
    score,
    max_score: points.agentAuth.max,
    reason_code: reasonCode(status, "agent_auth_readiness_incomplete"),
    observed: { score, issues: Arr.reverse(issues) },
    evidence: {
      auth_method: "oauth_metadata",
      auth_flow_completed: false,
      task_success: "unknown",
      verification_scope: "metadata_and_documentation",
    },
    details: "Agent auth readiness issues: %{issues}.",
    details_bindings: { issues: issues.length === 0 ? "none" : Arr.join(issues, ", ") },
    recommendation:
      status === "pass"
        ? null
        : "Document self-serve API-key creation with named scopes and a same-site creation link in /auth.md, or publish OAuth discovery and protected-resource metadata with PKCE S256, scopes and an auth walkthrough.",
    why: credentialsWhy,
    code_example:
      "# /auth.md\n# Authentication for agents\n\nUse OAuth 2.0 authorization code with PKCE S256. Request the narrowest scope for the task. Protected API endpoints return WWW-Authenticate with resource metadata.",
    references: [
      rfc8414,
      rfc9728,
      { title: "RFC 7636: PKCE", url: "https://datatracker.ietf.org/doc/html/rfc7636" },
    ],
  };
};

/**
 * An auth surface: an auth signal, an OAuth document or a non-empty
 * `WWW-Authenticate` header. auth.md documents auth but is not an auth
 * surface: a public site can publish one only to say that it needs no account.
 */
const hasAuthSurface = (input: ReadinessInput, wwwAuthenticate: string | undefined): boolean =>
  input.authSignals ||
  input.oauth !== undefined ||
  input.resource !== undefined ||
  (wwwAuthenticate ?? "") !== "";

/** 5.14 Agent Auth Readiness (10 points, conditional). */
export const agentAuthReadiness = (input: ReadinessInput): Checkpoint => {
  const wwwAuthenticate = headerValue(input.headers, "www-authenticate");
  const apiKey = documentedApiKey(input.authMd, input.baseUrl);
  const oauthMetadata = input.oauth !== undefined || input.resource !== undefined;
  if (apiKey.complete || (apiKey.self_serve && !oauthMetadata)) {
    return apiKeyCheckpoint(apiKey);
  }
  return hasAuthSurface(input, wwwAuthenticate)
    ? oauthReadiness(input, wwwAuthenticate)
    : authSkip("5.14", "Agent Auth Readiness");
};

/**
 * `auth_metadata_evidence/1`: the default evidence of the auth checkpoints.
 * The own evidence of a checkpoint wins over the defaults.
 */
export const withAuthMetadataEvidence = (checkpoint: Checkpoint): Checkpoint => ({
  ...checkpoint,
  evidence: {
    verification_scope: "metadata_only",
    auth_flow_completed: false,
    task_success: "unknown",
    ...checkpoint.evidence,
  },
});

/** The two OAuth metadata documents of the site, fetched at the same time. */
export const fetchOauthDocuments = (
  baseUrl: string,
  rule: AuthDocumentRule = anyAuthDocument,
): Effect.Effect<
  {
    readonly oauth: OauthDocument | undefined;
    readonly resource: JsonObject | undefined;
  },
  never,
  Fetcher
> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const [oauth, resource] = yield* Effect.all(
      [fetchFirstOauthJson(fetcher, baseUrl, rule), fetchProtectedResource(fetcher, baseUrl, rule)],
      { concurrency: "unbounded" },
    );
    return { oauth, resource };
  });

/** The three auth documents of the site, fetched at the same time. */
export const fetchAuthDocuments = (
  baseUrl: string,
  rule: AuthDocumentRule = anyAuthDocument,
): Effect.Effect<
  {
    readonly oauth: OauthDocument | undefined;
    readonly resource: JsonObject | undefined;
    readonly authMd: TextResult | undefined;
  },
  never,
  Fetcher
> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const [{ oauth, resource }, authMd] = yield* Effect.all(
      [
        fetchOauthDocuments(baseUrl, rule),
        Effect.map(Effect.result(fetcher.fetchText(`${baseUrl}/auth.md`)), Result.getOrUndefined),
      ],
      { concurrency: "unbounded" },
    );
    return { oauth, resource, authMd };
  });

/**
 * Runs 5.12, 5.13 and 5.14. The Elixir checker fetches the documents one
 * after the other and fetches them again for 5.14 from the scan cache. The
 * port fetches the three independent documents at the same time and reads
 * each one once, so a slow site uses the checker budget once, not three
 * times. The discovery paths keep their order: the second path is fetched
 * only when the first gives no document.
 */
export const checkAuth = (
  baseUrl: string,
  headers: Headers,
  authSignals: boolean,
): Effect.Effect<ReadonlyArray<Checkpoint>, never, Fetcher> =>
  Effect.gen(function* () {
    const { oauth, resource, authMd } = yield* fetchAuthDocuments(baseUrl);
    const readiness = agentAuthReadiness({
      oauth: oauth?.doc,
      resource,
      authMd,
      headers,
      authSignals,
      baseUrl,
    });
    return Arr.map(
      [
        oauthDiscovery(oauth, authSignals),
        oauthProtectedResource(resource, headers, authSignals),
        readiness,
      ],
      withAuthMetadataEvidence,
    );
  });
