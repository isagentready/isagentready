/**
 * Canonical path normalization for the API Worker request frame.
 *
 * Matches the default rules of `FindMyWay`: strip from the first `;`, rewrite
 * `%25` to `%2525` before `decodeURI` (preserving literal `%25` and `%2F`
 * escapes), collapse repeated slashes, remove a trailing slash, and lowercase.
 * Returns `Option.none()` when `decodeURI` fails on a malformed percent escape,
 * matching `FindMyWay`, which treats the path as unroutable.
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** The canonical path that the router matches for `path`, or `None` when unroutable. */
export const routePath = (path: string): Option.Option<string> => {
  const withoutMatrix = Str.split(path, ";")[0] ?? path;
  const escapedPercent = Str.replaceAll(withoutMatrix, "%25", "%2525");
  return Option.map(Option.liftThrowable(decodeURI)(escapedPercent), (decoded) => {
    const collapsed = Str.replaceAll(decoded, /\/{2,}/gu, "/");
    const trimmed = collapsed.length > 1 ? Str.replace(/\/+$/u, "")(collapsed) : collapsed;
    return Str.toLowerCase(trimmed);
  });
};
