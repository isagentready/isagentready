/**
 * A change of the fonts changes the rendered PDF and OG image, so it must raise the version of the
 * template and the card. The OG route serves a stored card of the current version without a new
 * render, so an old card stays in use until the version changes.
 *
 * When a font file changes, raise `REPORT_TEMPLATE_VERSION` or `OG_CARD_VERSION` in `src/keys.ts`
 * and write the new hash and version here.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { ogFontBytes, reportFonts } from "../src/fonts.ts";
import { OG_CARD_VERSION, REPORT_TEMPLATE_VERSION, sha256Hex } from "../src/keys.ts";

/** The SHA-256 of the parts after each other. A text part counts as its UTF-8 bytes. */
const sha256 = (parts: ReadonlyArray<string | Uint8Array>): Effect.Effect<string> => {
  const bytes = Arr.map(parts, (part) =>
    typeof part === "string" ? new TextEncoder().encode(part) : part,
  );
  const joined = new Uint8Array(Arr.reduce(bytes, 0, (total, part) => total + part.byteLength));
  Arr.reduce(bytes, 0, (offset, part) => {
    joined.set(part, offset);
    return offset + part.byteLength;
  });
  return sha256Hex(joined);
};

describe("the render versions", () => {
  // Version 4: the v3 card of WebMCP Audit shows the headline of its scan page.
  it.effect("raise the OG card version for the Archivo fonts", () =>
    Effect.gen(function* () {
      expect({
        version: OG_CARD_VERSION,
        fonts: yield* sha256(ogFontBytes()),
      }).toEqual({
        version: 4,
        fonts: "b35a68e0f13c922344c1223cb4af2cb754ff28b4ed9646ce3a2f1c60485112fa",
      });
    }),
  );

  it.effect("raise the PDF template version for the Archivo fonts", () =>
    Effect.gen(function* () {
      expect({
        version: REPORT_TEMPLATE_VERSION,
        fonts: yield* sha256(
          Arr.flatMap(reportFonts, (font) => [font.family, font.weight, font.woff2Base64]),
        ),
      }).toEqual({
        version: 6,
        fonts: "c08dcbe12bf251e6bdf294b04b9be2885ff5b12ce79907ba9f4a8adfc3ec5056",
      });
    }),
  );
});
