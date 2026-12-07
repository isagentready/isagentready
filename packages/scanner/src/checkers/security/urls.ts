/** URL predicates of `SecurityChecker`. */
import * as Arr from "effect/Array";
import { type JsonValue, isJsonArray } from "../../json.ts";
import { parseUri } from "../../uri.ts";

/** `valid_http_url?/1`: a string that `URI.parse/1` reads with an `http` or `https` scheme and a host. */
export const isValidHttpUrl = (value: JsonValue | undefined): boolean => {
  if (typeof value !== "string") {
    return false;
  }
  const uri = parseUri(value);
  return (uri.scheme === "http" || uri.scheme === "https") && (uri.host ?? "") !== "";
};

/** `valid_url_list?/1`: a non-empty list of valid HTTP URLs. */
export const isValidUrlList = (value: JsonValue | undefined): boolean =>
  isJsonArray(value) && value.length > 0 && Arr.every(value, (item) => isValidHttpUrl(item));
