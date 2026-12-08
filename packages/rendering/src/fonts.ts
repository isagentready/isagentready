/**
 * The bundled fonts in the form that each renderer takes: WOFF2 as base64 for
 * the `data:` URIs of the print HTML, TrueType bytes for resvg.
 */
import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import { FONT_BASE64 } from "./font-data.ts";
import type { EmbeddedFont } from "./report-html.ts";

const base64Of = (name: string): string => FONT_BASE64[name] ?? "";

/** The fonts of the PDF report: Archivo (weight 700 to 800) for headings, DM Sans for text. */
export const reportFonts: ReadonlyArray<EmbeddedFont> = [
  { family: "Archivo", weight: "700 800", woff2Base64: base64Of("Archivo-Variable.woff2") },
  { family: "DM Sans", weight: "400 700", woff2Base64: base64Of("DMSans-Variable.woff2") },
];

/**
 * The TrueType bytes of the OG card fonts: DM Sans 500 and 700 for the text, Archivo 800 (a static
 * instance) for the domain, the score and the grade, and Archivo 700 for the smaller headings.
 */
export const ogFontBytes = (): ReadonlyArray<Uint8Array> =>
  Arr.filterMap(
    ["DMSans-Medium.ttf", "DMSans-Bold.ttf", "Archivo-Bold.ttf", "Archivo-ExtraBold.ttf"],
    (name) => Base64.decode(base64Of(name)),
  );
