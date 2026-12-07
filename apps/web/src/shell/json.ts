/**
 * JSON for an inline `<script>` element. The same escapes as `Jason.encode!(value, escape: :html_safe)`:
 * the text cannot close the script element or start an HTML comment.
 */
const escapes: Readonly<Record<string, string>> = {
  "<": "\\u003C",
  ">": "\\u003E",
  "&": "\\u0026",
  "/": "\\/",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

export const htmlSafeJson = (value: unknown): string =>
  (JSON.stringify(value) ?? "null").replace(/[<>&/\u2028\u2029]/g, (char) => escapes[char] ?? char);
