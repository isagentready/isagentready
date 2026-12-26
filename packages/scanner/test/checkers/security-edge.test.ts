/**
 * Edge cases of the security checker: malformed header values, hostile
 * page and document content, the reason codes of `reason_code_test.exs`,
 * and the scanner cases of `scanner_test.exs` that need the real checker.
 *
 * The expected values of the malformed inputs come from Elixir 1.20 (a
 * differential run of `SecurityChecker.check/4` on the same inputs).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { Checker } from "../../src/checker.ts";
import type { CategoryId, CategoryResult } from "../../src/checkpoint.ts";
import { categoryIds } from "../../src/checkpoint.ts";
import { securityChecker } from "../../src/checkers/security.ts";
import { documentsScopes, markdownLinkTargets } from "../../src/checkers/security/auth-docs.ts";
import {
  cspHasMeaningfulDirectives,
  parseHstsMaxAge,
} from "../../src/checkers/security/headers.ts";
import { TransportError } from "../../src/fetch-errors.ts";
import type { JsonValue } from "../../src/json.ts";
import { runScan } from "../../src/scanner.ts";
import { makeStubFetcher, page } from "../support/stub-fetcher.ts";
import { repeat } from "../support/text.ts";
import {
  apiEndpoint,
  securityCheckpoint as checkpoint,
  corsFetcher,
  corsMetadata,
  corsResult,
  fullFetchResult,
  markdown,
  preflightFor,
  probeOrigin,
  runSecurity,
  runSecurityWith,
  securityInput,
} from "./security-support.ts";
import {
  expectLinearTime,
  expectLinearTimeEffect,
  scalingTestOptions,
} from "@isagentready/test-support/scaling";

const headerItem = (headers: Record<string, string>, id: string) =>
  Effect.map(runSecurity(securityInput({ headers })), (result) => checkpoint(result, id));

describe("parse_hsts_max_age/1", () => {
  it("reads the first max-age directive with any case and spacing", () => {
    expect(parseHstsMaxAge("MAX-AGE = 63072000 ;INCLUDESUBDOMAINS")).toBe(63_072_000n);
    expect(parseHstsMaxAge("max-age\t=\t31536000")).toBe(31_536_000n);
    expect(parseHstsMaxAge("max-age=abc, max-age=5")).toBe(5n);
    expect(parseHstsMaxAge("max-age=00031536000")).toBe(31_536_000n);
  });

  it("gives 0 without ASCII digits after the equals sign", () => {
    expect(parseHstsMaxAge('max-age="31536000"')).toBe(0n);
    expect(parseHstsMaxAge("max-age=-5")).toBe(0n);
    expect(parseHstsMaxAge("max_age=31536000")).toBe(0n);
    expect(parseHstsMaxAge("max-age=٣١٥٣٦٠٠٠")).toBe(0n);
    expect(parseHstsMaxAge("")).toBe(0n);
  });

  it("keeps an integer above 2^53 exact in the binding", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const item = yield* headerItem(
          { "strict-transport-security": "max-age=99999999999999999999999; includeSubDomains" },
          "5.3",
        );
        expect(item.status).toBe("pass");
        expect(item.details_bindings).toEqual({ max_age: "99999999999999999999999" });
      }),
    ));

  it.effect("passes at exactly one year and is partial one second below", () =>
    Effect.gen(function* () {
      const year = yield* headerItem(
        { "strict-transport-security": "max-age=31536000;includesubdomains" },
        "5.3",
      );
      const below = yield* headerItem(
        { "strict-transport-security": "max-age=31535999; includeSubDomains" },
        "5.3",
      );
      expect([year.status, year.score]).toEqual(["pass", 20]);
      expect([below.status, below.score]).toEqual(["partial", 10]);
    }),
  );

  it.effect("fails an empty or a directive-only header", () =>
    Effect.gen(function* () {
      for (const value of ["", "includeSubDomains", "max-age=0; includeSubDomains"]) {
        const item = yield* headerItem({ "strict-transport-security": value }, "5.3");
        expect([item.status, item.reason_code], value).toEqual(["fail", "hsts_max_age_invalid"]);
        expect(item.observed).toEqual({ value });
      }
    }),
  );
});

describe("csp_has_meaningful_directives?/1", () => {
  it("rejects empty and mixed-content directives in any case", () => {
    expect(cspHasMeaningfulDirectives("")).toBe(false);
    expect(cspHasMeaningfulDirectives(" ; ; ")).toBe(false);
    expect(cspHasMeaningfulDirectives("UPGRADE-INSECURE-REQUESTS; BLOCK-ALL-MIXED-CONTENT")).toBe(
      false,
    );
    // A trivial prefix is enough, as `String.starts_with?/2` in Elixir.
    expect(cspHasMeaningfulDirectives("block-all-mixed-contentX")).toBe(false);
  });

  it("trims Unicode whitespace as String.trim/1 does", () => {
    // U+0085 is whitespace for Elixir; U+00A0 too.
    expect(cspHasMeaningfulDirectives("\u0085upgrade-insecure-requests")).toBe(false);
    expect(cspHasMeaningfulDirectives("upgrade-insecure-requests; ")).toBe(false);
    expect(cspHasMeaningfulDirectives("default-src *")).toBe(true);
  });

  it.effect("is partial with an empty header value", () =>
    Effect.gen(function* () {
      const item = yield* headerItem({ "content-security-policy": "" }, "5.4");
      expect([item.status, item.reason_code]).toEqual(["partial", "csp_trivial"]);
    }),
  );
});

describe("header value rules", () => {
  it.effect("5.5 passes only the exact lowercase value nosniff", () =>
    Effect.gen(function* () {
      for (const value of ["NOSNIFF", " nosniff", "nosniff, nosniff", ""]) {
        const item = yield* headerItem({ "x-content-type-options": value }, "5.5");
        expect([item.status, item.reason_code], value).toEqual([
          "fail",
          "x_content_type_options_invalid",
        ]);
      }
    }),
  );

  it.effect("5.6 upcases the X-Frame-Options value with the Unicode rules", () =>
    Effect.gen(function* () {
      expect((yield* headerItem({ "x-frame-options": "deny" }, "5.6")).status).toBe("pass");
      // `String.upcase("ſ")` is "S", so the long s passes as in Elixir.
      expect((yield* headerItem({ "x-frame-options": "ſameorigin" }, "5.6")).status).toBe("pass");
      for (const value of [" DENY", "DENY, DENY", "sameorigin ", ""]) {
        expect((yield* headerItem({ "x-frame-options": value }, "5.6")).status, value).toBe("fail");
      }
    }),
  );

  it.effect("5.6 finds frame-ancestors anywhere in the CSP, in any case", () =>
    Effect.gen(function* () {
      const item = yield* headerItem({ "content-security-policy": "FRAME-ANCESTORS *" }, "5.6");
      expect(item.status).toBe("pass");
    }),
  );

  it.effect("5.9 fails only the exact value unsafe-url", () =>
    Effect.gen(function* () {
      for (const value of ["Unsafe-URL", " unsafe-url", ""]) {
        const item = yield* headerItem({ "referrer-policy": value }, "5.9");
        expect(item.status, value).toBe("pass");
      }
    }),
  );

  it.effect("5.13 accepts only a Basic, Bearer or Digest challenge with a parameter", () =>
    Effect.gen(function* () {
      const status = (value: string) =>
        Effect.map(
          runSecurity(securityInput({ headers: { "www-authenticate": value } })),
          (result) => checkpoint(result, "5.13").status,
        );
      expect(yield* status("bearer x")).toBe("pass");
      expect(yield* status("  Basic  y")).toBe("pass");
      for (const value of ["Digest", "Negotiate abc", "Bearer x", ""]) {
        // The header is an auth signal, so the checkpoint fails instead of skipping.
        expect(yield* status(value), value).toBe("fail");
      }
    }),
  );

  it.effect("5.14 treats an empty WWW-Authenticate value as no auth surface but a signal", () =>
    Effect.gen(function* () {
      const result = yield* runSecurity(securityInput({ headers: { "www-authenticate": "" } }));
      // The header key is an auth signal (`Map.has_key?/2`), so 5.14 scores the metadata.
      expect(checkpoint(result, "5.14").status).toBe("fail");
    }),
  );

  it.effect("5.10 recognizes the broad tools Permissions-Policy forms", () =>
    Effect.gen(function* () {
      const form = `<form toolname="search" tooldescription="Search products"><input name="q"></form>`;
      const status = (policy: string) =>
        Effect.map(
          runSecurity(securityInput({ html: form, headers: { "permissions-policy": policy } })),
          (result) => checkpoint(result, "5.10").status,
        );
      for (const policy of [
        "tools=*",
        "geolocation=(), tools = ( * )",
        "TOOLS=*",
        "a=b,\ttools=(*)",
      ]) {
        expect(yield* status(policy), policy).toBe("partial");
      }
      for (const policy of ["camera=();tools=(self)", "xtools=*", " tools=*"]) {
        expect(yield* status(policy), policy).toBe("pass");
      }
    }),
  );
});

describe("5.7 CORS edge cases", () => {
  it.effect("skips a probe whose response comes from another origin", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(
            200,
            { "access-control-allow-origin": "*" },
            "https://cdn.example.com/x",
          ),
          preflight: preflightFor(origin),
        })),
        "5.7",
      );
      expect(item.evidence).toEqual({ skip_reason: "invalid_probe_response" });
    }),
  );

  it.effect("skips a refused preflight from another origin", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult(() => ({
          response: null,
          preflight: corsMetadata(403, {}, "https://other.example/api/items"),
        })),
        "5.7",
      );
      expect(item.evidence).toEqual({ skip_reason: "invalid_probe_response" });
    }),
  );

  it.effect("skips without Access-Control-Allow-Origin evidence", () =>
    Effect.gen(function* () {
      for (const headers of [{}, { "access-control-allow-origin": "" }]) {
        const item = checkpoint(
          yield* corsResult((origin) => ({
            response: corsMetadata(200, headers),
            preflight: preflightFor(origin),
          })),
          "5.7",
        );
        expect(item.evidence).toEqual({ skip_reason: "no_cross_origin_api_evidence" });
      }
    }),
  );

  it.effect("skips a failed probe with the inspected reason", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult(() => new TransportError({ reason: "timeout" })),
        "5.7",
      );
      expect(item.evidence).toEqual({
        skip_reason: "probe_failed:%Req.TransportError{reason: :timeout}",
      });
    }),
  );

  it.effect("fails another specific origin", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(200, { "access-control-allow-origin": "https://example.com" }),
          preflight: preflightFor(origin),
        })),
        "5.7",
      );
      expect(item.reason_code).toBe("cors_origin_not_permitted");
    }),
  );

  it.effect("reads mixed-case header names and credentials in any case", () =>
    Effect.gen(function* () {
      const item = checkpoint(
        yield* corsResult((origin) => ({
          response: corsMetadata(200, {
            "Access-Control-Allow-Origin": "*",
            "ACCESS-CONTROL-ALLOW-CREDENTIALS": "TRUE",
          }),
          preflight: preflightFor(origin),
        })),
        "5.7",
      );
      expect(item.reason_code).toBe("cors_origin_not_permitted");
      expect(item.evidence?.["response_headers"]).toEqual({
        "access-control-allow-origin": "*",
        "access-control-allow-credentials": "TRUE",
      });
    }),
  );

  it.effect("does not accept a wildcard header list for the authorization header rule", () =>
    Effect.gen(function* () {
      // The probe requests only content-type, so a wildcard list passes.
      const item = checkpoint(
        yield* corsResult(() => ({
          response: corsMetadata(200, { "access-control-allow-origin": "*" }),
          preflight: corsMetadata(204, {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": " , get ,",
            "access-control-allow-headers": "*",
          }),
        })),
        "5.7",
      );
      expect(item.status).toBe("pass");
    }),
  );

  it.effect("fails a preflight with a non-2xx status or another origin", () =>
    Effect.gen(function* () {
      for (const preflight of [
        corsMetadata(301, {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET",
          "access-control-allow-headers": "content-type",
        }),
        corsMetadata(
          204,
          {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET",
            "access-control-allow-headers": "content-type",
          },
          "https://www.example.com/api/items",
        ),
      ]) {
        const item = checkpoint(
          yield* corsResult(() => ({
            response: corsMetadata(200, { "access-control-allow-origin": "*" }),
            preflight,
          })),
          "5.7",
        );
        expect(item.reason_code).toBe("cors_preflight_constraints_not_permitted");
      }
    }),
  );

  it.effect("skips an untrusted endpoint on another origin than the page", () =>
    Effect.gen(function* () {
      const result = yield* runSecurity(
        securityInput({
          surfaces: ["website", "api"],
          apiEndpoint: "https://api.example.com/items",
        }),
      );
      expect(checkpoint(result, "5.7").evidence).toEqual({ skip_reason: "untrusted_api_endpoint" });
    }),
  );

  it.effect("skips an endpoint that is not an HTTP URL", () =>
    Effect.gen(function* () {
      for (const endpoint of ["ftp://example.com/x", "https://", "/api/items"]) {
        const result = yield* runSecurity(
          securityInput({ surfaces: ["website", "api"], apiEndpoint: endpoint }),
        );
        expect(checkpoint(result, "5.7").evidence, endpoint).toEqual({
          skip_reason: "no_verified_api_endpoint",
        });
      }
    }),
  );

  it.effect("uses the effective canonical origin for verified API CORS", () =>
    Effect.gen(function* () {
      // `CanonicalApiCorsFetcher` of scanner_test.exs: the page redirects to www.
      const endpoint = "https://www.example.com/items";
      const fetcher = corsFetcher(() => ({
        response: corsMetadata(200, { "access-control-allow-origin": "*" }, endpoint),
        preflight: corsMetadata(
          204,
          {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET",
            "access-control-allow-headers": "content-type",
          },
          endpoint,
        ),
      }));
      const result = yield* runSecurityWith(
        securityInput({
          url: "https://example.com/start",
          requestedUrl: "https://example.com/start",
          surfaces: ["website", "api"],
          apiEndpoint: endpoint,
          fetchResult: { ...fullFetchResult, final_url: "https://www.example.com/" },
        }),
        fetcher.layer,
      );
      expect(checkpoint(result, "5.7").status).toBe("pass");
    }),
  );
});

describe("auth signal detection", () => {
  const authStatus = (html: string) =>
    Effect.map(runSecurity(securityInput({ html })), (result) => checkpoint(result, "5.12").status);

  it.effect("matches sign-in paths with a locale and an account segment", () =>
    Effect.gen(function* () {
      for (const html of [
        `<a href="/LOGIN/">x</a>`,
        `<a href="/nl-be/account/signin">x</a>`,
        `<a href="/en/users/sessions">Go</a>`,
        `<a href=" /login ">x</a>`,
        `<form action="/oauth/authorize"></form>`,
      ]) {
        expect(yield* authStatus(html), html).toBe("fail");
      }
    }),
  );

  it.effect("matches sign-in labels with a trailing preposition only", () =>
    Effect.gen(function* () {
      for (const html of [
        `<a href="/x">  Sign up with Google</a>`,
        `<a href="/x">register to vote</a>`,
        `<a href="/x">Create an account</a>`,
        `<a href="/x">LOGIN</a>`,
        `<button><span>Log in</span> via SSO</button>`,
        `<input type="SUBMIT" value="Sign in">`,
        `<a href="/x">Login<script>x</script></a>`,
      ]) {
        expect(yield* authStatus(html), html).toBe("fail");
      }
      for (const html of [
        `<a href="/x">Sign in!</a>`,
        `<a href="/x">create  account</a>`,
        `<input type="text" value="Sign in">`,
      ]) {
        expect(yield* authStatus(html), html).toBe("skip");
      }
    }),
  );

  it.effect("rejects targets with user information, other schemes and invalid references", () =>
    Effect.gen(function* () {
      for (const html of [
        `<a href="https://user:pw@example.com/login">x</a>`,
        `<a href="//evil.example/login">Sign in</a>`,
        `<form action="mailto:a@b">Sign in</form>`,
        `<a href="/a b/login">x</a>`,
        `<a href="/é/login">Sign in</a>`,
        `<a href="/%zz/login">x</a>`,
      ]) {
        expect(yield* authStatus(html), html).toBe("skip");
      }
    }),
  );

  it.effect("a password input in a template counts in the browser tree", () =>
    Effect.gen(function* () {
      // The template content is part of the tree (see the port guide), as in Floki.
      expect(yield* authStatus(`<template><input type="password"></template>`)).toBe("fail");
    }),
  );
});

describe("browser tree differences (the port guide asks for both expectations)", () => {
  const at = (html: string, finalUrl = "https://example.com/app") =>
    runSecurity(securityInput({ html, fetchResult: { ...fullFetchResult, final_url: finalUrl } }));

  it.effect("keeps whitespace-only text between elements in a label", () =>
    Effect.gen(function* () {
      // Mochiweb drops the space and reads "Log inwith Google", so Elixir skips 5.12 to 5.14.
      // The browser tree reads "Log in with Google": a sign-in label, so the port fails them.
      for (const html of [
        `<button><span>Log in</span> <span>with Google</span></button>`,
        `<a href="/x"><b>Create</b> <b>account</b></a>`,
      ]) {
        const result = yield* at(html);
        for (const id of ["5.12", "5.13", "5.14"]) {
          expect(
            [checkpoint(result, id).status, checkpoint(result, id).max_score],
            `${id} ${html}`,
          ).toEqual(["fail", 10]);
        }
      }
    }),
  );

  it.effect("keeps whitespace-only text in the risky words of a form", () =>
    Effect.gen(function* () {
      // Elixir reads "checkout" and gives 5.11 partial (5). The browser tree reads "check out".
      const result = yield* at(
        `<form toolautosubmit><input name=q><span>check</span> <span>out</span></form>`,
      );
      expect([checkpoint(result, "5.11").status, checkpoint(result, "5.11").score]).toEqual([
        "pass",
        10,
      ]);
    }),
  );

  it.effect("gives a valueless action or href the empty value, so it targets the page", () =>
    Effect.gen(function* () {
      // Mochiweb gives `action` the value "action", so Elixir resolves another path and skips.
      // A browser submits an empty action to the page URL, here a sign-in path.
      const form = yield* at(
        `<form action method=post><input name=q></form>`,
        "https://example.com/login",
      );
      const link = yield* at(`<a href>Continue</a>`, "https://example.com/signin");
      expect(checkpoint(form, "5.12").status).toBe("fail");
      expect(checkpoint(link, "5.12").status).toBe("fail");
    }),
  );

  it.effect("closes a nested form, so only the outer form is a tool", () =>
    Effect.gen(function* () {
      // Mochiweb keeps the nested form: Elixir counts 2 tools, 5.10 partial (7).
      const result = yield* at(
        `<form toolname="a_bc" tooldescription="bc"><div><form toolname="xyz" tooldescription="q"><input name=n></form></div></form>`,
      );
      const item = checkpoint(result, "5.10");
      expect([item.status, item.score, item.observed]).toEqual([
        "pass",
        10,
        { tools: 1, issues: [] },
      ]);
    }),
  );
});

describe("5.14 auth.md rules", () => {
  const readiness = (body: string, overrides: Parameters<typeof markdown>[1] = {}) =>
    Effect.map(
      runSecurity(
        securityInput({ html: `<a href="/login">Login</a>` }),
        makeStubFetcher({ text: { "https://example.com/auth.md": markdown(body, overrides) } }),
      ),
      (result) => checkpoint(result, "5.14"),
    );
  const padding = repeat("x", 80);

  it.effect("needs status 200, a text or Markdown type, a heading and 80 characters", () =>
    Effect.gen(function* () {
      const valid = `# Token docs\n\n${padding}`;
      expect((yield* readiness(valid)).score).toBe(2);
      expect((yield* readiness(valid, { content_type: "TEXT/PLAIN; charset=utf-8" })).score).toBe(
        2,
      );
      expect((yield* readiness(valid, { content_type: "text/html" })).score).toBe(0);
      expect((yield* readiness(valid, { status: 203 })).score).toBe(0);
      expect((yield* readiness(`Token docs\n${padding}`)).score).toBe(0);
      expect((yield* readiness("# Token docs short")).score).toBe(0);
      expect((yield* readiness(`#auth.md\n${repeat("a", 80)}`)).score).toBe(2);
      expect((yield* readiness(`# Plain docs\n\n${padding}`)).score).toBe(0);
    }),
  );

  it.effect("counts grapheme clusters for the 80-character minimum", () =>
    Effect.gen(function* () {
      // 39 flags are 78 UTF-16 units per flag pair: 2 + 39 graphemes.
      const flags = `# ${repeat("🇳🇱", 39)}token`;
      expect((yield* readiness(flags)).score).toBe(0);
      expect((yield* readiness(`# ${repeat("🇳🇱", 80)}token`)).score).toBe(2);
    }),
  );

  it("finds Markdown link targets as Regex.scan does", () => {
    expect(markdownLinkTargets("[a](b) [c](d e) [](x) [f](g)")).toEqual(["b", "g"]);
    expect(markdownLinkTargets("[[[[a](https://example.com/x)")).toEqual(["https://example.com/x"]);
    expect(markdownLinkTargets("[a]\n(b) [a](b\n) [a](b)")).toEqual(["b"]);
    expect(markdownLinkTargets("[a](b)(c) [x] [y](z)")).toEqual(["b", "z"]);
  });

  it("measures the scope window in UTF-8 bytes", () => {
    // The window starts after the word: a space and the fill must fit in 500 bytes.
    const at = (fill: string) => documentsScopes(`scope ${fill}\`abc\``);
    expect(at(repeat("x", 499))).toBe(true);
    expect(at(repeat("x", 500))).toBe(false);
    expect(at(`${repeat("é", 249)}a`)).toBe(true);
    expect(at(`${repeat("é", 249)}ab`)).toBe(false);
    expect(at(`${repeat("😀", 124)}abc`)).toBe(true);
    expect(at(`${repeat("😀", 124)}abcd`)).toBe(false);
  });

  it("needs a word boundary around scope and a closed code span", () => {
    expect(documentsScopes("Scopes `read:items`")).toBe(true);
    expect(documentsScopes("SCOPE:`a`")).toBe(true);
    expect(documentsScopes("telescope `a`")).toBe(false);
    expect(documentsScopes("scoped `a`")).toBe(false);
    expect(documentsScopes("scope `1a`")).toBe(false);
    expect(documentsScopes("scope `a b`")).toBe(false);
    expect(documentsScopes("scope `a` ")).toBe(true);
    expect(documentsScopes("scope `a")).toBe(false);
    expect(documentsScopes("scope_x `a`")).toBe(false);
    expect(documentsScopes("scope `a.b:c_d*-e`")).toBe(true);
  });
});

describe("5.14 PKCE values", () => {
  const pkceScore = (methods: JsonValue | undefined) =>
    Effect.map(
      runSecurity(
        securityInput({ html: `<a href="/login">Login</a>` }),
        makeStubFetcher({
          json: {
            "https://example.com/.well-known/oauth-authorization-server": {
              issuer: "https://example.com",
              code_challenge_methods_supported: methods ?? null,
            },
          },
        }),
      ),
      (result) => checkpoint(result, "5.14").score,
    );

  it.effect("upcases each value after to_string/1, also chardata lists", () =>
    Effect.gen(function* () {
      expect(yield* pkceScore(["s256"])).toBe(3);
      expect(yield* pkceScore(["ſ256"])).toBe(3);
      expect(yield* pkceScore([["S2", "56"]])).toBe(3);
      expect(yield* pkceScore([[83, 50, 53, 54]])).toBe(3);
      expect(yield* pkceScore([1.5, true, null, "S256"])).toBe(3);
      expect(yield* pkceScore("S256")).toBe(0);
      expect(yield* pkceScore(undefined)).toBe(0);
    }),
  );

  it.effect("walks a deeply nested chardata list without recursion", () =>
    Effect.gen(function* () {
      const deep = (depth: number, inner: JsonValue): JsonValue => {
        let value = inner;
        for (let level = 0; level < depth; level += 1) {
          value = [value];
        }
        return value;
      };
      expect(yield* pkceScore([deep(100_000, "S256")])).toBe(3);
      expect(yield* pkceScore([deep(100_000, { a: 1 })])).toBe(0);
    }),
  );

  it.effect("treats a value that Elixir cannot convert as no match instead of a crash", () =>
    Effect.gen(function* () {
      // Elixir raises Protocol.UndefinedError here and loses the whole category.
      expect(yield* pkceScore([{ a: 1 }])).toBe(0);
      expect(yield* pkceScore([[-1]])).toBe(0);
      expect(yield* pkceScore([[0xd800]])).toBe(0);
    }),
  );
});

describe("hostile input stays linear", () => {
  it("handles unclosed link brackets, repeated link starts, and long code spans", () => {
    expect(markdownLinkTargets(repeat("[", 1_000))).toEqual([]);
    expect(markdownLinkTargets(repeat("[a](b", 1_000))).toEqual([]);
    expect(markdownLinkTargets(`${repeat("[a](b", 3)})`)).toEqual(["b[a](b[a](b"]);
    expect(documentsScopes(`${repeat("scope ", 1_000)}\`${repeat("a", 5_000)}`)).toBe(false);
  });

  it("scans many unclosed link brackets in linear time", scalingTestOptions, () => {
    expectLinearTime(62_500, (size) => repeat("[", size), markdownLinkTargets);
    expectLinearTime(
      31_250,
      (size) => `${repeat("[", size)}a](${repeat("x", size)}`,
      markdownLinkTargets,
    );
  });

  it("scans many repeated link starts in linear time", scalingTestOptions, () => {
    // Each `](` starts a target run up to the next `)` or whitespace, which the runs share.
    expectLinearTime(2_500, (size) => repeat("[a](b", size), markdownLinkTargets);
  });

  it("scans many scope words and long code spans in linear time", scalingTestOptions, () => {
    const body = (size: number): string => `${repeat("scope ", size)}\`${repeat("a", size * 5)}`;
    expectLinearTime(12_500, body, documentsScopes);
  });

  it.effect("skips 5.12 on a long page URL with many non-auth links", () =>
    Effect.gen(function* () {
      const pageUrl = `https://example.com/${repeat("p", 2_000)}`;
      const result = yield* runSecurity(
        securityInput({
          html: repeat(`<a href="/x">y</a>`, 500),
          fetchResult: { ...fullFetchResult, final_url: pageUrl },
        }),
      );
      expect(checkpoint(result, "5.12").status).toBe("skip");
    }),
  );

  it.effect(
    "parses a long page URL once for many links",
    () =>
      Effect.gen(function* () {
        const pageUrl = `https://example.com/${repeat("p", 2_000)}`;
        const scan = (links: number) =>
          runSecurity(
            securityInput({
              html: repeat(`<a href="/x">y</a>`, links),
              fetchResult: { ...fullFetchResult, final_url: pageUrl },
            }),
          );
        yield* expectLinearTimeEffect((scale) => scan(1_250 * scale));
      }),
    scalingTestOptions,
  );

  it.effect(
    "runs the checker on a hostile page in linear time",
    () =>
      Effect.gen(function* () {
        const scan = (size: number) =>
          runSecurity(
            securityInput({
              html: `${repeat("<a href='/x'>", size)}${repeat("sign in ", size)}`,
            }),
            makeStubFetcher({}),
          );
        yield* expectLinearTimeEffect((scale) => scan(1_250 * scale));
      }),
    scalingTestOptions,
  );

  it.effect(
    "runs the checker on a hostile HSTS header in linear time",
    () =>
      Effect.gen(function* () {
        const scan = (size: number) =>
          runSecurity(
            securityInput({
              headers: { "strict-transport-security": repeat("max-age ", 5 * size) },
            }),
            makeStubFetcher({}),
          );
        yield* expectLinearTimeEffect((scale) => scan(1_250 * scale));
      }),
    scalingTestOptions,
  );

  it.effect(
    "runs the checker on a hostile auth.md in linear time",
    () =>
      Effect.gen(function* () {
        const scan = (size: number) =>
          runSecurity(
            securityInput({}),
            makeStubFetcher({
              text: {
                "https://example.com/auth.md": markdown(
                  `# Token\n${repeat(". create ", 5 * size)}${repeat("\n", 5 * size)}${repeat("[", 5 * size)}`,
                ),
              },
            }),
          );
        yield* expectLinearTimeEffect((scale) => scan(1_250 * scale));
      }),
    scalingTestOptions,
  );
});

// ── reason_code_test.exs ──────────────────────────────────────────────────

const snakeCase = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

const richHtml = `<!DOCTYPE html>
<html lang="en">
<head><title>Example Store</title></head>
<body>
<a href="/checkout">checkout</a>
<form action="/checkout" method="post"><input name="email" type="email"><input name="card"><button></button></form>
<script src="/app.js"></script>
</body>
</html>`;
const shellHtml = `<!DOCTYPE html><html><head></head><body><div id="root"></div><script src="/a.js"></script></body></html>`;

describe("reason codes (reason_code_test.exs)", () => {
  const scenarios = (): ReadonlyArray<Effect.Effect<CategoryResult>> => {
    const fetchResult = { ...fullFetchResult, final_url: "http://example.com", ssl_valid: false };
    const surfaces = ["website", "api", "auth", "mcp", "commerce"];
    const broken = () =>
      makeStubFetcher({
        json: {
          "https://example.com/.well-known/oauth-authorization-server": { unexpected: true },
          "https://example.com/.well-known/oauth-protected-resource": { unexpected: true },
        },
      });
    return [
      runSecurity(
        securityInput({
          html: richHtml,
          headers: { "content-type": "text/html" },
          fetchResult,
          surfaces,
        }),
      ),
      runSecurity(securityInput({ html: shellHtml, fetchResult, surfaces })),
      runSecurity(
        securityInput({
          html: richHtml,
          headers: { "x-robots-tag": "noindex" },
          fetchResult,
          surfaces,
        }),
        broken(),
      ),
      runSecurity(securityInput({ html: shellHtml, fetchResult, surfaces }), broken()),
    ];
  };

  it.effect("every fail and partial checkpoint has a snake_case reason_code and a JSON map", () =>
    Effect.gen(function* () {
      const results = yield* Effect.all(scenarios());
      const failing = Arr.filter(
        Arr.flatMap(results, (result) => result.checkpoints),
        (item) => item.status === "fail" || item.status === "partial",
      );
      expect(failing.length).toBeGreaterThan(0);
      for (const item of failing) {
        expect(item.reason_code, item.id).toMatch(snakeCase);
        expect(
          typeof item.observed === "object" &&
            item.observed !== null &&
            !Arr.isArray(item.observed),
          item.id,
        ).toBe(true);
      }
      expect(Arr.some(failing, (item) => item.status === "partial")).toBe(true);
    }),
  );

  it.effect("pass and skip checkpoints carry no reason_code", () =>
    Effect.gen(function* () {
      const results = yield* Effect.all(scenarios());
      for (const item of Arr.flatMap(results, (result) => result.checkpoints)) {
        if (item.status === "pass" || item.status === "skip") {
          expect(item.reason_code ?? null, item.id).toBeNull();
        }
      }
    }),
  );
});

// ── scanner_test.exs ──────────────────────────────────────────────────────

const passingCategory = (category: CategoryId): CategoryResult => ({
  category,
  score: 1,
  max_score: 1,
  checkpoints: [],
});

const checkersWithSecurity = (
  overrides: Partial<Record<CategoryId, Checker["check"]>> = {},
): ReadonlyArray<Checker> =>
  Arr.map(categoryIds, (category) =>
    category === "security"
      ? securityChecker
      : {
          category,
          check: overrides[category] ?? (() => Effect.succeed(passingCategory(category))),
        },
  );

const training = {
  check: () => Effect.succeed({ checks: [], summary: "No AI training protections detected." }),
};

describe("the scanner with the security checker (scanner_test.exs)", () => {
  it.effect("contains a crash in an auth fetch to the auth checkpoints", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: { "https://example.com": page("<html><body>Hello</body></html>") },
        json: {
          "https://example.com/.well-known/oauth-authorization-server": Effect.die(
            new Error("simulated security checker crash"),
          ),
        },
      });
      const result = yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers: checkersWithSecurity(),
        trainingExposure: training,
      }).pipe(Effect.provide(stub.layer));
      const security = Arr.findFirst(
        result.categories,
        (category) => category.category === "security",
      );
      expect(
        security._tag === "Some"
          ? Arr.map(security.value.checkpoints, (item) => [item.id, item.status])
          : [],
      ).toEqual([
        ["5.1", "pass"],
        ["5.3", "fail"],
        ["5.4", "fail"],
        ["5.5", "fail"],
        ["5.6", "fail"],
        ["5.7", "skip"],
        ["5.9", "fail"],
        ["5.10", "skip"],
        ["5.11", "skip"],
        ["5.12", "fail"],
        ["5.13", "fail"],
        ["5.14", "fail"],
      ]);
    }),
  );

  it.effect("does not activate CORS from a failed 4.19 operation", () =>
    Effect.gen(function* () {
      // A partial 4.19 with a 404 gives no verified endpoint, so the checker gets `apiEndpoint: null`.
      const result = yield* runSecurityWith(
        securityInput({ surfaces: ["website", "api"], apiEndpoint: null }),
        corsFetcher(() => ({
          response: corsMetadata(404, { "access-control-allow-origin": "*" }),
          preflight: preflightFor(probeOrigin),
        })).layer,
      );
      expect(checkpoint(result, "5.7").evidence).toEqual({
        skip_reason: "no_verified_api_endpoint",
      });
    }),
  );

  it.effect("gives the checker the verified endpoint of 4.19 on the final origin", () =>
    Effect.gen(function* () {
      const seen: Array<string | null> = [];
      const stub = makeStubFetcher({
        page: {
          "https://example.com": page("<html></html>", { final_url: "https://example.com/" }),
        },
      });
      const checkers = Arr.map(categoryIds, (category): Checker => {
        if (category === "agent_protocols") {
          return {
            category,
            check: () =>
              Effect.succeed({
                category,
                score: 5,
                max_score: 5,
                checkpoints: [
                  {
                    id: "4.19",
                    name: "Live API verification",
                    status: "pass",
                    score: 5,
                    max_score: 5,
                    details: "ok",
                    details_bindings: { url: apiEndpoint, response_status: 200 },
                  },
                ],
              }),
          };
        }
        if (category === "security") {
          return {
            category,
            check: (input) =>
              Effect.sync(() => {
                seen.push(input.apiEndpoint);
                return passingCategory(category);
              }),
          };
        }
        return { category, check: () => Effect.succeed(passingCategory(category)) };
      });
      yield* runScan("https://example.com", {
        methodologyVersion: "v",
        checkers,
        trainingExposure: training,
      }).pipe(Effect.provide(stub.layer));
      expect(seen).toEqual([apiEndpoint]);
    }),
  );
});
