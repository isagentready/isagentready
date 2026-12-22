/**
 * The URLs of a parsed page as a browser reads them (WHATWG URL). The rules
 * that follow Elixir use the parser of `uri.ts` instead.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import { byteSize, trim } from "../elixir.ts";
import type { HtmlNode } from "./parser.ts";
import { find, getAttribute } from "./query.ts";

/** The longest URL attribute and the longest resolved URL. */
const maxUrlBytes = 2_048;

/**
 * A URL attribute against a base URL, or `undefined`. A value above
 * `maxUrlBytes`, an empty value, a value that does not parse, a scheme other
 * than HTTP(S) and a result above the limit give `undefined`. The limit keeps
 * the cost of each attribute linear in its own value.
 */
export const resolveUrlAttribute = (value: string, baseUrl: string): URL | undefined => {
  if (byteSize(value) > maxUrlBytes || trim(value) === "") {
    return undefined;
  }
  const url = URL.parse(value, baseUrl);
  return url === null ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    byteSize(url.href) > maxUrlBytes
    ? undefined
    : url;
};

/**
 * The base URL of the page: the first `<base href>`, else the page URL. A
 * base URL that does not resolve to an HTTP(S) URL, or is too long, counts as
 * absent. `live` is the document without its `<template>` elements.
 */
export const documentBaseUrl = (live: ReadonlyArray<HtmlNode>, pageUrl: string): string =>
  Option.getOrElse(
    Option.flatMap(Arr.head(find(live, "base[href]")), (base) =>
      Option.map(
        Option.fromNullishOr(resolveUrlAttribute(getAttribute(base, "href") ?? "", pageUrl)),
        (url) => url.href,
      ),
    ),
    () => pageUrl,
  );
