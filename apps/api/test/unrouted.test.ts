/**
 * Path normalization for unrouted controller answers and API quota matching.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import { isUnroutedApiPath, unroutedAnswer } from "../src/http/unrouted.ts";

const readJson = (response: HttpServerResponse.HttpServerResponse): Effect.Effect<unknown> =>
  Effect.promise(() => HttpServerResponse.toWeb(response).json());

describe("isUnroutedApiPath", () => {
  it.each([
    ["/api/v2/checkpoints/%FF", true],
    ["//api/v2/checkpoints/%FF", true],
    ["/api//v2///checkpoints//%FF", true],
    ["/api/v2/checkpoints/%FF/", true],
    ["/API/v2/checkpoints/%FF", true],
    ["/Api/V2/Checkpoints/AbC%FF/", true],
    ["/api/v2/checkpoints/%FF;x", true],
    ["//api/v2/methodology/%FF/", true],
    ["/API/V2/METHODOLOGY/%FF/SCORING/", true],
    ["//FAVICON/%FF/", false],
    ["/api/v2/checkpoints/valid/", false],
    ["/api/v2/checkpoints/valid;x%FF", false],
    ["//API/v1/scan/%FF/", false],
    ["/api/v2/checkpoint\u017F/%FF", false],
  ] as const)("%s -> %s", (path, expected) => {
    expect(isUnroutedApiPath(path)).toBe(expected);
  });
});

describe("unroutedAnswer", () => {
  it.effect("normalizes repeated slashes, trailing slashes, and case on checkpoint paths", () =>
    Effect.gen(function* () {
      for (const path of [
        "//api/v2/checkpoints/%FF",
        "/api/v2/checkpoints/%FF/",
        "/API/v2/checkpoints/%FF",
        "/api/v2/checkpoints/%FF;x",
      ]) {
        const matched = unroutedAnswer("GET", path);
        expect(Option.isSome(matched)).toBe(true);
        if (Option.isSome(matched)) {
          expect(matched.value.status).toBe(404);
          expect(yield* readJson(matched.value)).toMatchObject({
            error: "checkpoint_not_found",
            detail: "No checkpoint has the id <<255>>",
            instance: path,
          });
        }
      }
    }),
  );

  it.effect("preserves original segment case in checkpoint id bytes", () =>
    Effect.gen(function* () {
      const matched = unroutedAnswer("GET", "/API/v2/checkpoints/AbC%FF/");
      expect(Option.isSome(matched)).toBe(true);
      if (Option.isSome(matched)) {
        expect(matched.value.status).toBe(404);
        expect(yield* readJson(matched.value)).toMatchObject({
          error: "checkpoint_not_found",
          detail: "No checkpoint has the id <<65, 98, 67, 255>>",
          instance: "/API/v2/checkpoints/AbC%FF/",
        });
      }
    }),
  );

  it.effect("normalizes methodology and favicon undecodable paths", () =>
    Effect.gen(function* () {
      for (const path of ["//API/v2/methodology/%FF/", "/API/V2/METHODOLOGY/%FF/SCORING/"]) {
        const matched = unroutedAnswer("HEAD", path);
        expect(Option.isSome(matched)).toBe(true);
        if (Option.isSome(matched)) {
          expect(matched.value.status).toBe(404);
          expect(yield* readJson(matched.value)).toMatchObject({
            error: "unknown_methodology_version",
            instance: path,
          });
        }
      }
      const favicon = unroutedAnswer("GET", "//FAVICON/%FF/");
      expect(Option.isSome(favicon)).toBe(true);
      if (Option.isSome(favicon)) {
        expect(favicon.value.status).toBe(400);
      }
    }),
  );

  it.effect("normalizes slashes, case, and matrix parameters on /mcp 405 answers", () =>
    Effect.gen(function* () {
      for (const path of ["//mcp", "/mcp/", "/MCP", "/MCP/", "/mcp;x"]) {
        const matched = unroutedAnswer("GET", path);
        expect(Option.isSome(matched)).toBe(true);
        if (Option.isSome(matched)) {
          expect(matched.value.status).toBe(405);
          expect(matched.value.headers["allow"]).toBe("POST");
          expect(yield* readJson(matched.value)).toMatchObject({
            error: "method_not_allowed",
            instance: path,
          });
        }
      }
      expect(Option.isNone(unroutedAnswer("POST", "/MCP/"))).toBe(true);
      expect(Option.isNone(unroutedAnswer("POST", "/API/v2/checkpoints/%FF"))).toBe(true);
    }),
  );
});
