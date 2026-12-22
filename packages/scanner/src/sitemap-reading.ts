/**
 * The sitemap in a response, under the reading of a methodology version.
 *
 * `elixir` parses the body text as the Elixir module does. `protocol` also
 * reads what the sitemap protocol permits or what crawlers accept: a gzip
 * file, and a `loc` with characters outside ASCII.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { unpackGzip } from "./gzip.ts";
import { maxXmlBytes, parseSitemap, type SitemapParse } from "./sitemap-xml.ts";
import { indexFrom } from "./text-scan.ts";
import { encodeUtf8, sanitizeUtf8 } from "./utf8.ts";

export type SitemapReading = "elixir" | "protocol";

/** The parts of a response that hold the sitemap. */
export interface SitemapSource {
  readonly body?: string;
  readonly gzip?: Uint8Array;
}

const encodedByte = (byte: number): string =>
  byte < 0x80 ? String.fromCharCode(byte) : `%${Str.toUpperCase(byte.toString(16))}`;

/**
 * The URL with each character outside ASCII percent-encoded. Every other
 * character stays, so the origin check still refuses a malformed URL. A host
 * name must be in its ASCII form.
 */
const encodedLoc = (loc: string): string =>
  Arr.join(Arr.map(Arr.fromIterable(encodeUtf8(loc)), encodedByte), "");

const encodedLocs = (parsed: SitemapParse): SitemapParse => {
  if (!parsed.ok) {
    return parsed;
  }
  const { sitemap } = parsed;
  return {
    ok: true,
    sitemap:
      sitemap.kind === "urlset"
        ? {
            kind: "urlset",
            entries: Arr.map(sitemap.entries, (entry) => ({
              ...entry,
              loc: encodedLoc(entry.loc),
            })),
          }
        : { kind: "index", children: Arr.map(sitemap.children, encodedLoc) },
  };
};

const unpackedSitemap = (gzip: Uint8Array): Effect.Effect<SitemapParse> =>
  Effect.map(unpackGzip(gzip, maxXmlBytes), (unpacked): SitemapParse => {
    switch (unpacked.kind) {
      case "ok":
        return parseSitemap(sanitizeUtf8(unpacked.body));
      case "too_large":
        return { ok: false, reasons: ["sitemap_too_large"] };
      case "invalid":
        return { ok: false, reasons: ["invalid_xml"] };
      default: {
        const exhaustive: never = unpacked;
        return exhaustive;
      }
    }
  });

/** The parsed sitemap of a response. */
export const readSitemapSource = (
  source: SitemapSource,
  reading: SitemapReading,
): Effect.Effect<SitemapParse> => {
  switch (reading) {
    case "elixir":
      return Effect.succeed(parseSitemap(source.body ?? ""));
    case "protocol":
      return Effect.map(
        source.gzip === undefined
          ? Effect.succeed(parseSitemap(source.body ?? ""))
          : unpackedSitemap(source.gzip),
        encodedLocs,
      );
    default: {
      const exhaustive: never = reading;
      return exhaustive;
    }
  }
};

const nonSpace = /[^\uFEFF\s]/g;
const htmlStart = /^(?:<!doctype\s+html|<html[\s>])/i;

/** The index after the first match of a global pattern at or after `from`, or -1. */
const indexAfter = (pattern: RegExp, body: string, from: number): number => {
  pattern.lastIndex = from;
  return pattern.test(body) ? pattern.lastIndex : -1;
};

/** The index of the first content after white space, comments and an XML declaration. */
const contentStart = (body: string): number => {
  let index = indexFrom(nonSpace, body, 0);
  while (index !== -1) {
    // An HTML parser also ends a comment at `--!>`.
    const end = Str.startsWith(body, "<!--", index)
      ? indexAfter(/--!?>/g, body, index)
      : Str.startsWith(body, "<?", index)
        ? indexAfter(/\?>/g, body, index)
        : -1;
    if (end === -1) {
      return index;
    }
    index = indexFrom(nonSpace, body, end);
  }
  return body.length;
};

/** An HTML page or an empty body: the answer of a site without a file at the path. */
export const isWebPage = (source: SitemapSource): boolean => {
  const body = source.body ?? "";
  const start = contentStart(body);
  return (
    source.gzip === undefined &&
    (start === body.length || htmlStart.test(Str.slice(body, start, start + 1_000)))
  );
};
