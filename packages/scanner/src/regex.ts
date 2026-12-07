/**
 * Character classes that reproduce PCRE classes of the Elixir scanner.
 *
 * An Elixir regex without the `u` flag works on bytes with ASCII classes. A
 * JavaScript `\s` also matches U+00A0, U+FEFF and other Unicode spaces, so a
 * port of a non-`u` regex uses `asciiSpace` in place of `\s`.
 */

/** PCRE `\s` without the `u` flag: space, tab, LF, VT, FF, CR. */
export const asciiSpace = "[\\t\\n\\v\\f\\r ]";

/** PCRE `\S` without the `u` flag. */
export const asciiNonSpace = "[^\\t\\n\\v\\f\\r ]";

/**
 * PCRE `\s` with the `u` flag (Unicode properties): the Unicode White_Space
 * characters, and U+180E. JavaScript `\s` also matches U+FEFF and misses
 * U+0085 and U+180E. The set is measured on Elixir 1.20.5 (OTP 29) over the
 * whole BMP.
 */
export const unicodeSpace =
  "[\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u180e\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";

/**
 * PCRE `$` without the `m` and `D` flags also matches before a final newline.
 * Append this in place of `$` in a port: `^[a-z]+` + `endAnchor`.
 */
export const endAnchor = "\\n?$";
