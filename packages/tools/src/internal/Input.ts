/** Bounds for a text field from a visitor before any whole-text work. */
import * as Str from "effect/String";

/**
 * The most UTF-16 code units of a form field that a tool reads. A URL, a
 * domain or a path is far shorter. The cut stops a trim or a scan over a
 * field of many megabytes.
 */
export const maxFieldUnits = 64 * 1024;

/** The first `maxFieldUnits` code units of a form field. */
export const capInput = (value: string): string =>
  value.length > maxFieldUnits ? Str.slice(value, 0, maxFieldUnits) : value;
