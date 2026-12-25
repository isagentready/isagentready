/**
 * `ia.agent-auth-metadata` of methodology `2027-01`: the merge of 5.12, 5.13
 * and 5.14. One fact moves one checkpoint: the auth metadata that an agent
 * needs to call a protected interface without a person.
 *
 * - Pass: protected resource metadata (RFC 9728) whose `resource` has the
 *   origin of the site and that names an authorization server, whose RFC
 *   8414 or OpenID Connect metadata has an `issuer` equal to that server
 *   URL, with `S256` in `code_challenge_methods_supported` and a non-empty
 *   `scopes_supported`.
 * - Partial: one of the two documents is valid by those rules, or the
 *   OpenAPI document of the site declares a security scheme that an
 *   operation uses (machine-readable API key or token auth).
 * - Fail: neither.
 *
 * A document that names another origin is not the metadata of the site
 * (RFC 8414 section 3.3, RFC 9728 section 3.3). The scoring applies the
 * checkpoint only to a protected interface.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint } from "../../checkpoint.ts";
import { Fetcher } from "../../fetcher.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { sameOrigin } from "../../origin.ts";
import { parseUri } from "../../uri.ts";

export const agentAuthMetadataId = "ia.agent-auth-metadata";
export const agentAuthMetadataMaxScore = 2;

type JsonObject = Readonly<Record<string, JsonValue>>;

const field = (doc: JsonObject | undefined, key: string): JsonValue | undefined =>
  doc === undefined ? undefined : doc[key];

const httpsUrl = (value: JsonValue | undefined): value is string =>
  typeof value === "string" &&
  Str.startsWith(value, "https://") &&
  parseUri(value).host !== undefined;

/** `scheme://host[:port]` of a URL. */
const extractOrigin = (url: string): string => {
  const uri = parseUri(url);
  const port = uri.port === undefined || uri.port === 443 || uri.port === 80 ? "" : `:${uri.port}`;
  return `${uri.scheme ?? "https"}://${uri.host ?? ""}${port}`;
};

const withoutTrailingSlash = (value: string): string =>
  Str.endsWith(value, "/") ? Str.slice(value, 0, -1) : value;

const nonEmptyStrings = (value: JsonValue | undefined): ReadonlyArray<string> =>
  isJsonArray(value)
    ? Arr.filter(value, (item): item is string => typeof item === "string" && item !== "")
    : [];

/** Protected resource metadata that names a server. Without one, the resource asks for no token. */
export const namesAuthorizationServer = (resource: JsonObject | undefined): boolean =>
  nonEmptyStrings(field(resource, "authorization_servers")).length > 0;

/** The authorization servers of valid protected resource metadata of the site, else `[]`. */
const protectedResourceServers = (
  origins: ReadonlyArray<string>,
  resource: JsonObject | undefined,
): ReadonlyArray<string> => {
  const id = field(resource, "resource");
  if (typeof id !== "string" || !Arr.some(origins, (origin) => sameOrigin(origin, id))) {
    return [];
  }
  return Arr.filter(nonEmptyStrings(field(resource, "authorization_servers")), (url) =>
    httpsUrl(url),
  );
};

/** Authorization server metadata whose issuer is the expected server URL. */
const isValidServerMetadata = (doc: JsonObject | undefined, issuer: string): boolean => {
  const value = field(doc, "issuer");
  return (
    typeof value === "string" &&
    withoutTrailingSlash(value) === withoutTrailingSlash(issuer) &&
    (httpsUrl(field(doc, "token_endpoint")) || httpsUrl(field(doc, "authorization_endpoint")))
  );
};

const supportsPkce = (doc: JsonObject | undefined): boolean =>
  Arr.contains(nonEmptyStrings(field(doc, "code_challenge_methods_supported")), "S256");

const hasScopes = (...docs: ReadonlyArray<JsonObject | undefined>): boolean =>
  Arr.some(docs, (doc) => nonEmptyStrings(field(doc, "scopes_supported")).length > 0);

/** The RFC 8414 and OpenID Connect metadata URLs of an issuer, in that order. */
const metadataUrls = (issuer: string): ReadonlyArray<string> => {
  const uri = parseUri(issuer);
  const port = uri.port === undefined || uri.port === 443 ? "" : `:${uri.port}`;
  const origin = `https://${uri.host ?? ""}${port}`;
  const path = withoutTrailingSlash(uri.path ?? "");
  return [
    `${origin}/.well-known/oauth-authorization-server${path}`,
    `${withoutTrailingSlash(issuer)}/.well-known/openid-configuration`,
  ];
};

const asObject = (value: Result.Result<JsonValue, unknown>): JsonObject | undefined =>
  Result.isSuccess(value) && isJsonObject(value.success) ? value.success : undefined;

/** The first valid metadata of the authorization server, else the first object. */
const serverMetadata = (issuer: string): Effect.Effect<JsonObject | undefined, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    let first: JsonObject | undefined;
    for (const url of metadataUrls(issuer)) {
      const doc = asObject(yield* Effect.result(fetcher.fetchJson(url)));
      if (isValidServerMetadata(doc, issuer)) {
        return doc;
      }
      first ??= doc;
    }
    return first;
  });

export interface AuthMetadataInput {
  readonly baseUrl: string;
  /** The site metadata at `/.well-known/oauth-authorization-server` or `openid-configuration`. */
  readonly oauth: JsonObject | undefined;
  /** The site metadata at `/.well-known/oauth-protected-resource`. */
  readonly resource: JsonObject | undefined;
  /** The final origin of the page after redirects; the metadata may name it. */
  readonly finalUrl?: string;
  /** The security scheme types that the OpenAPI document of the site uses (4.5 evidence). */
  readonly securitySchemes: ReadonlyArray<string>;
}

const base = {
  id: agentAuthMetadataId,
  name: "Agent auth metadata",
  max_score: agentAuthMetadataMaxScore,
  why: "An agent can call a protected API or MCP server without a person only when the site publishes machine-readable auth metadata.",
  code_example: null,
  references: [
    {
      title: "RFC 9728 OAuth 2.0 Protected Resource Metadata",
      url: "https://www.rfc-editor.org/rfc/rfc9728",
    },
    {
      title: "RFC 8414 OAuth 2.0 Authorization Server Metadata",
      url: "https://www.rfc-editor.org/rfc/rfc8414",
    },
  ],
} as const;

/** The metadata of the authorization server that the protected resource names, or `undefined`. */
const namedServerMetadata = (
  input: AuthMetadataInput,
  issuer: string | undefined,
): Effect.Effect<JsonObject | undefined, never, Fetcher> => {
  if (issuer === undefined) {
    return Effect.undefined;
  }
  return sameOrigin(input.baseUrl, issuer) && isValidServerMetadata(input.oauth, issuer)
    ? Effect.succeed(input.oauth)
    : serverMetadata(issuer);
};

/** The status of the checkpoint from the facts of the site. */
type Grade = "complete" | "some" | "none";

interface AuthFacts {
  readonly servers: ReadonlyArray<string>;
  readonly serverValid: boolean;
  readonly ownServerValid: boolean;
  readonly complete: boolean;
  readonly schemes: ReadonlyArray<string>;
}

const gradeOf = (facts: AuthFacts): Grade => {
  if (facts.complete) {
    return "complete";
  }
  const some =
    facts.servers.length > 0 ||
    facts.serverValid ||
    facts.ownServerValid ||
    facts.schemes.length > 0;
  return some ? "some" : "none";
};

const recommendation =
  "Publish protected resource metadata (RFC 9728) for your origin that names an authorization server with RFC 8414 metadata, PKCE S256 and scopes.";

const checkpointOf = (grade: Grade, observed: Readonly<Record<string, JsonValue>>): Checkpoint => {
  switch (grade) {
    case "complete":
      return {
        ...base,
        status: "pass",
        score: 2,
        observed,
        details:
          "Protected resource metadata names an authorization server with valid metadata, PKCE S256 and scopes.",
        recommendation: null,
      };
    case "some":
      return {
        ...base,
        status: "partial",
        score: 1,
        reason_code: "agent_auth_metadata_incomplete",
        observed,
        details:
          "The site publishes part of the auth metadata that an agent needs, but not a complete OAuth chain with PKCE S256 and scopes.",
        recommendation,
      };
    case "none":
      return {
        ...base,
        status: "fail",
        score: 0,
        reason_code: "agent_auth_metadata_missing",
        observed,
        details:
          "The site has a protected interface but publishes no auth metadata for its origin.",
        recommendation,
      };
    default: {
      const exhaustive: never = grade;
      return exhaustive;
    }
  }
};

/** `ia.agent-auth-metadata` from the documents of the site. */
export const checkAgentAuthMetadata = (
  input: AuthMetadataInput,
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.gen(function* () {
    const origins =
      input.finalUrl === undefined ? [input.baseUrl] : [input.baseUrl, input.finalUrl];
    const servers = protectedResourceServers(origins, input.resource);
    const issuer = servers[0];
    const external = yield* namedServerMetadata(input, issuer);
    const serverValid = issuer !== undefined && isValidServerMetadata(external, issuer);
    const facts: AuthFacts = {
      servers,
      serverValid,
      ownServerValid: Arr.some(origins, (origin) =>
        isValidServerMetadata(input.oauth, extractOrigin(origin)),
      ),
      complete: serverValid && supportsPkce(external) && hasScopes(external, input.resource),
      schemes: input.securitySchemes,
    };
    return checkpointOf(gradeOf(facts), {
      protected_resource: servers.length > 0,
      authorization_server: serverValid || facts.ownServerValid,
      security_schemes: [...input.securitySchemes],
    });
  });
