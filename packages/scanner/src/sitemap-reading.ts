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
import { sanitizeUtf8 } from "./utf8.ts";

export type SitemapReading = "elixir" | "protocol";

/** The parts of a response that hold the sitemap. */
export interface SitemapSource {
  readonly body?: string;
  readonly gzip?: Uint8Array;
}

const outsideAscii = /[\u{80}-\u{10FFFF}]/u;

/** The URL with percent-encoded characters and an ASCII host name, as a browser requests it. */
const encodedLoc = (loc: string): string =>
  outsideAscii.test(loc) ? (URL.parse(loc)?.href ?? loc) : loc;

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

// Anchored: optional white space, an optional XML declaration, then the end or an HTML start.
const htmlOrEmpty = /^[\uFEFF\s]*(?:<\?xml[^>]*>\s*)?(?:$|<!doctype\s+html|<html[\s>])/i;

/** An HTML page or an empty body: the answer of a site without a file at the path. */
export const isWebPage = (source: SitemapSource): boolean =>
  source.gzip === undefined && htmlOrEmpty.test(Str.slice(source.body ?? "", 0, 4_096));
