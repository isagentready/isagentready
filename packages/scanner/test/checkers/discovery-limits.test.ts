/**
 * Values from a scanned site stay within the size limits of `site-values.ts`.
 * Elixir has no limits: this is a deliberate difference. The scanner applies
 * `limitCheckpoint` to each checkpoint of each checker, so these tests apply
 * it to the checkpoint of the checker.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { limitCheckpoint, siteValueLimits, truncationMarker } from "../../src/site-values.ts";
import { checkpoint, notFound, robotsOnly, runCheck } from "./discovery-support.ts";

const site = "https://example.com";
const longType = `text/plain; x=${Str.repeat("y", 5_000)}`;
const cut = `${Str.slice(longType, 0, siteValueLimits.url)}${truncationMarker}`;

describe("site value limits", () => {
  it.effect("cuts a long content type in observed and in the bindings of 1.7", () =>
    Effect.gen(function* () {
      const result = yield* runCheck(
        site,
        "",
        {},
        {
          ...robotsOnly(notFound),
          [site]: { status: 200, content_type: longType, body: "plain", vary: "" },
        },
      );
      // The checker leaves the limit to the scanner: a second pass of the
      // limit counts the marker of the first pass against the text budget.
      expect(checkpoint(result, "1.7")?.observed).toMatchObject({ content_type: longType });
      expect(limitCheckpoint(checkpoint(result, "1.7"))).toMatchObject({
        reason_code: "markdown_negotiation_missing",
        observed: { content_type: cut },
        details_bindings: { content_type: cut },
      });
    }),
  );
});
