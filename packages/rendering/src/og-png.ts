/**
 * Rasterizes the OG card with resvg (WebAssembly). No browser, no network:
 * resvg loads only the font buffers of the call, never a system font, and
 * resolves no `<image>` (the card has none, and nothing calls
 * `resolveImage`).
 *
 * The caller initializes the WebAssembly module one time with `initWasm`:
 * the Worker passes its compiled module, a test passes the file bytes.
 */
import { Resvg } from "@resvg/resvg-wasm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { isPng } from "./keys.ts";
import { OG_FONT_FAMILY, OG_PIXEL_WIDTH } from "./og-panel.ts";

export class OgRenderFailed extends Schema.TaggedError<OgRenderFailed>()(
  "@isagentready/rendering/OgRenderFailed",
  { reason: Schema.String },
) {}

/** The PNG bytes of an SVG card at twice its size: 2400 by 1260 pixels. */
export const ogPng = (
  svg: string,
  fonts: ReadonlyArray<Uint8Array>,
): Effect.Effect<Uint8Array, OgRenderFailed> =>
  Effect.try({
    try: () => {
      const resvg = new Resvg(svg, {
        font: {
          fontBuffers: [...fonts],
          defaultFontFamily: OG_FONT_FAMILY,
          sansSerifFamily: OG_FONT_FAMILY,
        },
        fitTo: { mode: "width", value: OG_PIXEL_WIDTH },
        shapeRendering: 2,
        textRendering: 1,
      });
      const image = resvg.render();
      const png = image.asPng();
      image.free();
      resvg.free();
      return png;
    },
    catch: (cause) => new OgRenderFailed({ reason: String(cause) }),
  }).pipe(Effect.filterOrFail(isPng, () => new OgRenderFailed({ reason: "not a PNG" })));
