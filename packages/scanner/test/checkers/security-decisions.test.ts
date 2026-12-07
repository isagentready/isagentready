/**
 * Scoring decisions of the security checker that the ported Elixir tests do
 * not pin: each test fixes one status, score, `reason_code` or issue that a
 * mutation of the decision code changed without a failing test.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { documentsScopes, markdownLinkTargets } from "../../src/checkers/security/auth-docs.ts";
import { siteValueLimits, truncationMarker } from "../../src/site-values.ts";
import { makeStubFetcher } from "../support/stub-fetcher.ts";
import { repeat } from "../support/text.ts";
import {
  securityCheckpoint as checkpoint,
  corsMetadata,
  corsResult,
  emptyFetchResult,
  markdown,
  preflightFor,
  probeOrigin,
  runSecurity,
  securityInput,
} from "./security-support.ts";

const oauthServer = "https://example.com/.well-known/oauth-authorization-server";
const openidConfiguration = "https://example.com/.well-known/openid-configuration";
const protectedResource = "https://example.com/.well-known/oauth-protected-resource";
const authMd = "https://example.com/auth.md";
const loginPage = `<a href="/login">Login</a>`;

const completeOauth = {
  issuer: "https://example.com",
  authorization_endpoint: "https://example.com/oauth/authorize",
  token_endpoint: "https://example.com/oauth/token",
};

const run = (
  html: string,
  config: Parameters<typeof makeStubFetcher>[0] = {},
  headers: Record<string, string> = {},
) => runSecurity(securityInput({ html, headers }), makeStubFetcher(config));

describe("5.1 decisions", () => {
  it.effect("observes https false when the final URL is HTTP", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* runSecurity(securityInput({ fetchResult: emptyFetchResult })),
        "5.1",
      );
      expect(item.observed).toEqual({ https: false });
    }),
  );
});

describe("5.7 decisions", () => {
  const specific = (comparison: (origin: string) => ReturnType<typeof preflightFor>) =>
    corsResult((origin) => ({
      response:
        origin === probeOrigin
          ? corsMetadata(200, { "access-control-allow-origin": probeOrigin })
          : comparison(origin),
      preflight: preflightFor(origin),
    }));

  it.effect("cannot judge the origin behavior from a comparison on another origin", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* specific(() => corsMetadata(200, {}, "https://other.example/api/items")),
        "5.7",
      );
      expect(item.evidence).toEqual({ skip_reason: "origin_behavior_unavailable" });
    }),
  );

  it.effect("cannot judge the origin behavior from a failed comparison response", () =>
    Effect.gen(function* () {
      const item = checkpoint(yield* specific(() => corsMetadata(500, {})), "5.7");
      expect(item.evidence).toEqual({ skip_reason: "origin_behavior_unavailable" });
    }),
  );

  it.effect("gives the pass and fail messages", () =>
    Effect.gen(function* () {
      const pass = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(200, { "access-control-allow-origin": "*" }),
          preflight: preflightFor(origin),
        })),
        "5.7",
      );
      const fail = checkpoint(
        yield* corsResult(() => ({ response: null, preflight: corsMetadata(403, {}) })),
        "5.7",
      );
      expect([pass.details, pass.recommendation]).toEqual([
        "The verified API endpoint permits the credential-free cross-origin probe.",
        null,
      ]);
      expect(fail.details).toBe("The verified API endpoint failed CORS validation: %{reason}.");
      expect(fail.recommendation).toMatch(/^Return a valid Access-Control-Allow-Origin/);
    }),
  );
});

describe("5.12 to 5.14 decisions", () => {
  it.effect("skips an empty discovery object and reads the second path", () =>
    Effect.gen(function* () {
      const result = yield* run(html(), {
        json: { [oauthServer]: {}, [openidConfiguration]: completeOauth },
      });
      expect(checkpoint(result, "5.12").details_bindings).toEqual({
        endpoint: openidConfiguration,
        surface_evidence: ["auth"],
      });
    }),
  );

  it.effect("names each missing protected-resource key", () =>
    Effect.gen(function* () {
      const resourceOnly = checkpoint(
        yield* run(html(), {
          json: { [protectedResource]: { resource: "x", authorization_servers: ["https://a.b"] } },
        }),
        "5.13",
      );
      const serversOnly = checkpoint(
        yield* run(html(), {
          json: { [protectedResource]: { resource: "https://a.b", authorization_servers: [] } },
        }),
        "5.13",
      );
      expect([resourceOnly.status, resourceOnly.score, resourceOnly.observed]).toEqual([
        "partial",
        5,
        { missing: ["resource"] },
      ]);
      expect(serversOnly.observed).toEqual({ missing: ["authorization_servers"] });
    }),
  );

  const readiness = (
    config: Parameters<typeof makeStubFetcher>[0],
    page = loginPage,
    headers = {},
  ) => Effect.map(run(page, config, headers), (result) => checkpoint(result, "5.14"));

  it.effect("counts scopes from either document", () =>
    Effect.gen(function* () {
      const fromOauth = yield* readiness({
        json: { [oauthServer]: { ...completeOauth, scopes_supported: ["a"] } },
      });
      const fromResource = yield* readiness({
        json: { [protectedResource]: { scopes_supported: ["a"] } },
      });
      expect(fromOauth.score).toBe(2);
      // The resource document has no `resource` key, so only the scopes count.
      expect(fromResource.score).toBe(2);
    }),
  );

  it.effect("counts a Bearer challenge as the protected-resource hint", () =>
    Effect.gen(function* () {
      const item = yield* readiness({}, "<p>docs</p>", { "www-authenticate": "Bearer x" });
      expect([item.status, item.score]).toEqual(["partial", 2]);
    }),
  );

  it.effect("counts the device code grant as agent-safe", () =>
    Effect.gen(function* () {
      const item = yield* readiness({
        json: { [oauthServer]: { ...completeOauth, grant_types_supported: ["device_code"] } },
      });
      expect(item.score).toBe(1);
    }),
  );

  it.effect("scores a protected-resource document as an auth surface without other signals", () =>
    Effect.gen(function* () {
      const item = yield* readiness(
        {
          json: {
            [protectedResource]: {
              resource: "https://a.b",
              authorization_servers: ["https://a.b"],
            },
          },
        },
        "<p>docs</p>",
      );
      expect([item.status, item.score]).toEqual(["partial", 2]);
    }),
  );

  const selfServeDocs =
    "# Authentication\n\nCreate an API key in the [dashboard](/settings/api-keys). Send the token in a header.";

  it.effect("uses the OAuth path for self-serve docs when OAuth metadata exists", () =>
    Effect.gen(function* () {
      const item = yield* readiness({
        text: { [authMd]: markdown(selfServeDocs) },
        json: {
          [protectedResource]: { resource: "https://a.b", authorization_servers: ["https://a.b"] },
        },
      });
      expect(item.evidence?.["auth_method"]).toBe("oauth_metadata");
      const alone = yield* readiness({ text: { [authMd]: markdown(selfServeDocs) } });
      expect([alone.status, alone.score, alone.recommendation]).toEqual([
        "partial",
        5,
        "Document the available API-key scopes and what each scope permits.",
      ]);
    }),
  );

  it.effect("uses the OAuth path for self-serve docs when an OAuth discovery document exists", () =>
    Effect.gen(function* () {
      const item = yield* readiness({
        text: { [authMd]: markdown(selfServeDocs) },
        json: { [oauthServer]: completeOauth },
      });
      expect(item.evidence?.["auth_method"]).toBe("oauth_metadata");
    }),
  );

  it.effect("does not count a docs link with user information as self-serve", () =>
    Effect.gen(function* () {
      const item = yield* readiness({
        text: {
          [authMd]: markdown(
            "# Authentication\n\nCreate an API key in the [dashboard](https://u:p@example.com/keys). Send the token.",
          ),
        },
      });
      expect(item.evidence?.["auth_method"]).toBe("oauth_metadata");
    }),
  );

  it.effect("gives a complete API-key path 10 points and no recommendation", () =>
    Effect.gen(function* () {
      const item = yield* readiness({
        text: { [authMd]: markdown(`${selfServeDocs}\n\nScopes: \`read:items\`.`) },
      });
      expect([item.status, item.score, item.recommendation]).toEqual(["pass", 10, null]);
    }),
  );

  it.effect("needs self-serve creation for the complete API-key path", () =>
    Effect.gen(function* () {
      // A valid auth.md with scopes but without a creation sentence stays on the OAuth path.
      const item = yield* readiness({
        text: {
          [authMd]: markdown(
            "# Authentication\n\nSend the token in the header. Scopes: `read:items` for reads, more text here.",
          ),
        },
      });
      expect([item.status, item.score, item.evidence?.["auth_method"]]).toEqual([
        "partial",
        2,
        "oauth_metadata",
      ]);
    }),
  );

  it.effect("needs a console word and a creation sentence for self-serve keys", () =>
    Effect.gen(function* () {
      const noConsole = yield* readiness({
        text: {
          [authMd]: markdown(
            "# Auth\n\nCreate an API key [here](/keys). Scopes: `a`. The token text is long enough for the rule.",
          ),
        },
      });
      const selfServe = yield* readiness({
        text: {
          [authMd]: markdown(
            "# Auth\n\nCreate an API key [here](/keys), self-serve. Scopes: `a`. token text",
          ),
        },
      });
      expect(noConsole.observed).toMatchObject({ score: 2 });
      expect(selfServe.observed).toEqual({
        self_serve_key_documented: true,
        scopes_documented: true,
      });
    }),
  );

  it.effect("gives a passing OAuth path no recommendation", () =>
    Effect.gen(function* () {
      const item = yield* readiness({
        text: {
          [authMd]: markdown(
            "# Authentication\n\nUse OAuth authorization code with PKCE S256. Request narrow scopes and use bearer tokens only.",
          ),
        },
        json: {
          [oauthServer]: {
            ...completeOauth,
            grant_types_supported: ["authorization_code"],
            code_challenge_methods_supported: ["S256"],
            scopes_supported: ["a"],
          },
          [protectedResource]: { resource: "https://a.b", authorization_servers: ["https://a.b"] },
        },
      });
      expect([item.status, item.recommendation]).toEqual(["pass", null]);
    }),
  );
});

const toolScript = (definition: string, options = "") =>
  `<script>document.modelContext.registerTool(${definition}${options === "" ? "" : `, ${options}`})</script>`;
const cleanTool = `{name: "search", description: "Search products", execute: f, annotations: {readOnlyHint: true, untrustedContentHint: true}}`;

describe("5.10 decisions", () => {
  const item510 = (page: string) => Effect.map(run(page), (result) => checkpoint(result, "5.10"));

  it.effect("needs both current attributes on a form", () =>
    Effect.gen(function* () {
      const item = yield* item510(`<form toolname="search" class="x"><input name="q"></form>`);
      expect(item.status).toBe("skip");
    }),
  );

  it.effect("accepts HTTPS and loopback origins and rejects others", () =>
    Effect.gen(function* () {
      for (const origin of [
        "https://ok.example",
        "http://localhost:3000",
        "http://127.0.0.1",
        "http://[::1]",
      ]) {
        const item = yield* item510(toolScript(cleanTool, `{signal, exposedTo: ["${origin}"]}`));
        expect([item.status, item.score], origin).toEqual(["pass", 10]);
      }
      for (const origin of ["http://example.com", "http://localhost.example"]) {
        const item = yield* item510(toolScript(cleanTool, `{signal, exposedTo: ["${origin}"]}`));
        expect([item.status, item.score], origin).toEqual(["partial", 9]);
      }
    }),
  );

  it.effect("scores an insecure origin without a signal as 8 of 10", () =>
    Effect.gen(function* () {
      const item = yield* item510(
        toolScript(cleanTool, `{exposedTo: ["http://insecure.example"]}`),
      );
      expect([item.status, item.score]).toEqual(["partial", 8]);
    }),
  );

  it.effect("needs both trust annotations on an imperative tool", () =>
    Effect.gen(function* () {
      const item = yield* item510(
        toolScript(
          `{name: "search", description: "Search products", execute: f, annotations: {readOnlyHint: true}}`,
          "{signal}",
        ),
      );
      expect([item.score, item.observed]).toEqual([
        8,
        { tools: 1, issues: ["imperative tools missing explicit trust annotations"] },
      ]);
    }),
  );

  it.effect("finds an inconsistent name and description", () =>
    Effect.gen(function* () {
      const item = yield* item510(
        `<form toolname="checkout-cart" tooldescription="Find products"><input name="q"></form>`,
      );
      expect([item.score, item.observed]).toEqual([
        7,
        { tools: 1, issues: ["tool name/description inconsistency"] },
      ]);
    }),
  );

  it.effect("scans the tool name, the field names and the parameter descriptions for secrets", () =>
    Effect.gen(function* () {
      const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789AB";
      for (const page of [
        `<form toolname="${token}" tooldescription="d"><input name="q"></form>`,
        `<form toolname="search" tooldescription="Search"><input name="${token}"></form>`,
        `<form toolname="search" tooldescription="Search"><input name="q" toolparamdescription="${token}"></form>`,
        toolScript(`{name: "search", description: "Search ${token}", execute: f}`),
      ]) {
        const item = yield* item510(page);
        expect(item.details_bindings?.["issues"], page).toMatch(
          /^sensitive data found \(GitHub PAT\)/,
        );
      }
    }),
  );

  it.effect("scans the name of an imperative tool for secrets", () =>
    Effect.gen(function* () {
      const item = yield* item510(
        toolScript(
          `{name: "ghp_abcdefghijklmnopqrstuvwxyz0123456789AB", description: "Search", execute: f}`,
        ),
      );
      expect(item.details_bindings?.["issues"]).toMatch(/^sensitive data found \(GitHub PAT\)/);
    }),
  );

  it.effect("gives a recommendation only when it does not pass", () =>
    Effect.gen(function* () {
      const pass = yield* item510(
        `<form toolname="search" tooldescription="Search"><input name="q"></form>`,
      );
      const partial = yield* item510(
        `<form toolname="search" tooldescription="Other"><input name="q"></form>`,
      );
      expect(pass.recommendation).toBeNull();
      expect(partial.recommendation).toMatch(/^Remove sensitive data/);
    }),
  );
});

describe("5.11 decisions", () => {
  const item511 = (page: string) => Effect.map(run(page), (result) => checkpoint(result, "5.11"));

  it.effect("gives the safe-by-default message without auto-submit forms", () =>
    Effect.gen(function* () {
      const item = yield* item511(`<form><input name="q"></form>`);
      expect([item.details, item.details_bindings]).toEqual([
        "No forms with current toolautosubmit annotations found. Safe by default.",
        undefined,
      ]);
    }),
  );

  it.effect("fails a risky auto-submit form with a card field name", () =>
    Effect.gen(function* () {
      const item = yield* item511(`<form toolautosubmit><input name="Card_Number"></form>`);
      expect([item.status, item.reason_code]).toEqual(["fail", "auto_submit_sensitive_form"]);
    }),
  );
});

describe("auth signal decisions", () => {
  it.effect("does not count a same-site link with another scheme", () =>
    Effect.gen(function* () {
      const result = yield* run(`<a href="ftp://example.com/login">x</a>`);
      expect(checkpoint(result, "5.12").status).toBe("skip");
    }),
  );
});

describe("auth.md scanner decisions", () => {
  it("ends a link target at whitespace after the label", () => {
    expect(markdownLinkTargets("[a ](b)")).toEqual(["b"]);
    expect(markdownLinkTargets("][a](b)")).toEqual(["b"]);
  });

  it("needs a closing backtick after a run of scope characters", () => {
    expect(documentsScopes("scope `ab")).toBe(false);
    expect(documentsScopes("scope `ab c`")).toBe(false);
  });

  it("counts U+0080 as 2 bytes and U+20AC as 3 bytes in the scope window", () => {
    expect(documentsScopes(`scope ${repeat("\u0080", 249)}a\`abc\``)).toBe(true);
    expect(documentsScopes(`scope ${repeat("\u0080", 250)}\`abc\``)).toBe(false);
    expect(documentsScopes(`scope ${repeat("€", 166)}a\`abc\``)).toBe(true);
    expect(documentsScopes(`scope ${repeat("€", 167)}\`abc\``)).toBe(false);
  });
});

const html = (): string => "<p>docs</p>";

describe("size limits on site values (a deliberate difference from Elixir)", () => {
  const long = repeat("x", 100_000);
  const observedValue = (observed: unknown): unknown =>
    typeof observed === "object" && observed !== null && "value" in observed
      ? observed.value
      : undefined;
  const isBounded = (value: unknown): boolean =>
    typeof value === "string" &&
    value.length === siteValueLimits.description + truncationMarker.length &&
    Str.endsWith(value, truncationMarker);

  it.effect("bounds header values in observed and in the bindings", () =>
    Effect.gen(function* () {
      const result = yield* runSecurity(
        securityInput({
          headers: {
            "strict-transport-security": `nothing ${long}`,
            "content-security-policy": `upgrade-insecure-requests; ${repeat("upgrade-insecure-requests;", 10_000)}`,
            "x-content-type-options": long,
            "referrer-policy": long,
            "www-authenticate": `Bearer ${long}`,
          },
        }),
      );
      expect(isBounded(observedValue(checkpoint(result, "5.3").observed))).toBe(true);
      expect(isBounded(checkpoint(result, "5.4").details_bindings?.["value"])).toBe(true);
      expect(isBounded(checkpoint(result, "5.5").details_bindings?.["other"])).toBe(true);
      expect(isBounded(checkpoint(result, "5.9").details_bindings?.["value"])).toBe(true);
      expect(isBounded(checkpoint(result, "5.13").details_bindings?.["value"])).toBe(true);
    }),
  );

  it.effect("bounds a huge max-age in the binding and observes it as text", () =>
    Effect.gen(function* () {
      const digits = repeat("9", 2_000);
      const item = checkpoint(
        yield* runSecurity(
          securityInput({ headers: { "strict-transport-security": `max-age=${digits}` } }),
        ),
        "5.3",
      );
      expect(item.status).toBe("partial");
      expect(item.details_bindings?.["max_age"]).toBe(
        `${repeat("9", siteValueLimits.name)}${truncationMarker}`,
      );
      expect(item.observed).toEqual({
        max_age: `${repeat("9", siteValueLimits.name)}${truncationMarker}`,
        include_subdomains: false,
      });
    }),
  );

  it.effect("bounds CORS header values in the evidence", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(200, { "access-control-allow-origin": "*", vary: long }),
          preflight: preflightFor(origin),
        })),
        "5.7",
      );
      const headers = item.evidence?.["response_headers"];
      expect(
        typeof headers === "object" &&
          headers !== null &&
          "vary" in headers &&
          isBounded(headers.vary),
      ).toBe(true);
    }),
  );
});
