/** The API Worker requires the web Worker secret for internal tools and page data. */
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";

/** The header that carries the shared secret. */
export const INTERNAL_SECRET_HEADER = "x-internal-secret";

const encoder = new TextEncoder();

/** Compares in a time that depends only on the sizes. */
const sameText = (left: string, right: string): boolean => {
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  let difference = a.length ^ b.length;
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
};

/** The secret check uses the decoded path that the router matches. */
export const internalAllowed = (
  path: string,
  header: string | undefined,
  secret: Redacted.Redacted<string> | null,
): boolean => {
  // The router ignores case and accepts a semicolon after a segment name.
  const lower = Str.toLowerCase(path);
  if (!Str.startsWith("/internal")(lower) && !Str.startsWith("/pages")(lower)) {
    return true;
  }
  const expected = secret === null ? "" : Redacted.value(secret);
  return expected !== "" && header !== undefined && sameText(header, expected);
};
