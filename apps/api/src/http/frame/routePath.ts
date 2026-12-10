/**
 * Canonical path normalization for the API Worker request frame.
 *
 * Matches the default rules of `FindMyWay`: strip from the first `;`, decode
 * percent escapes with `decodeURI` (preserving `%2F` inside one segment),
 * collapse repeated slashes, remove a trailing slash, and lowercase.
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** The canonical path that the router matches for `path`. */
export const routePath = (path: string): string => {
  const withoutMatrix = Str.split(path, ";")[0] ?? path;
  const decoded = Option.getOrElse(
    Option.liftThrowable(decodeURI)(withoutMatrix),
    () => withoutMatrix,
  );
  const collapsed = Str.replaceAll(decoded, /\/{2,}/gu, "/");
  const trimmed = collapsed.length > 1 ? Str.replace(/\/+$/u, "")(collapsed) : collapsed;
  return Str.toLowerCase(trimmed);
};
