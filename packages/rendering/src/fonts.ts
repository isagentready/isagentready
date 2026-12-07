/**
 * The bundled fonts in the form that each renderer takes: WOFF2 as base64 for
 * the `data:` URIs of the print HTML, TrueType bytes for resvg.
 */
import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import { FONT_BASE64 } from "./font-data.ts";
import type { EmbeddedFont } from "./report-html.ts";

const base64Of = (name: string): string => FONT_BASE64[name] ?? "";

/** The fonts of the PDF report: Clash Display for headings, DM Sans for text. */
export const reportFonts: ReadonlyArray<EmbeddedFont> = [
  { family: "Clash Display", weight: "700", woff2Base64: base64Of("ClashDisplay-Bold.woff2") },
  { family: "Clash Display", weight: "600", woff2Base64: base64Of("ClashDisplay-Semibold.woff2") },
  { family: "Clash Display", weight: "500", woff2Base64: base64Of("ClashDisplay-Medium.woff2") },
  { family: "DM Sans", weight: "400 700", woff2Base64: base64Of("DMSans-Variable.woff2") },
];

/**
 * The OpenType bytes of the OG card fonts: DM Sans 500 and 700 for the text, and the official
 * OpenType file of Clash Display Bold for the domain, the score and the grade.
 */
export const ogFontBytes = (): ReadonlyArray<Uint8Array> =>
  Arr.filterMap(["DMSans-Medium.ttf", "DMSans-Bold.ttf", "ClashDisplay-Bold.otf"], (name) =>
    Base64.decode(base64Of(name)),
  );
