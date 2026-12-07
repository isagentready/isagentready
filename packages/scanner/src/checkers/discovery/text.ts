/**
 * Text helpers of the discovery checker. Each function reads a fetched body,
 * which is untrusted input, so each one runs in linear time.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { downcase, downcaseAscii, isAscii, trim } from "../../elixir.ts";
import { isHtmlDocument } from "../../helpers.ts";
import { isJsonObject, type JsonValue } from "../../json.ts";
import { indexFrom } from "../../text-scan.ts";
import { tagTextContains } from "./markup-scan.ts";

/** `media_type/1`: the part before `;`, trimmed and lowercase. A non-string gives `""`. */
export const mediaType = (contentType: unknown): string =>
  typeof contentType === "string" ? downcase(trim(Str.split(contentType, ";")[0] ?? "")) : "";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * The first `count` grapheme clusters of `value` (`String.slice(value, 0,
 * count)`). The segmenter stops after `count`, so a large body costs only
 * its prefix.
 */
export const leadingGraphemes = (value: string, count: number): string => {
  if (isAscii(value) && !Str.includes(value, "\r\n")) {
    return Str.slice(value, 0, count);
  }
  let end = 0;
  let seen = 0;
  for (const segment of segmenter.segment(value)) {
    if (seen === count) {
      break;
    }
    end = segment.index + segment.segment.length;
    seen += 1;
  }
  return Str.slice(value, 0, end);
};

/** `String.length(value) >= count`, without counting the rest of a large body. */
export const hasGraphemes = (value: string, count: number): boolean => {
  let seen = 0;
  for (const _segment of segmenter.segment(value)) {
    seen += 1;
    if (seen >= count) {
      return true;
    }
  }
  return seen >= count;
};

const closingBracket = /\]/g;
const closingParen = /\)/g;
const openingBracket = /\[/g;

/**
 * `String.match?(body, ~r/\[[^\]]+\]\([^)]+\)/)`. A `[` matches when the
 * first `]` after it is not next to it, `(` follows that `]`, and a `)`
 * follows later with at least one character between. All `[` before one `]`
 * share that `]`, so the scan reads each part a bounded number of times.
 */
export const hasMarkdownLink = (body: string): boolean => {
  let checked = -1;
  for (
    let open = indexFrom(openingBracket, body, 0);
    open !== -1;
    open = indexFrom(openingBracket, body, open + 1)
  ) {
    const close = indexFrom(closingBracket, body, open + 1);
    if (close === -1) {
      return false;
    }
    if (close > open + 1 && close !== checked) {
      checked = close;
      const end = body[close + 1] === "(" ? indexFrom(closingParen, body, close + 2) : -2;
      if (end > close + 2) {
        return true;
      }
      // Without a `)` after this point, no later `[` can match either.
      if (end === -1) {
        return false;
      }
    }
    // Every `[` before `close` shares its result.
    open = Math.max(open, close - 1);
  }
  return false;
};

const errorWords = ["404", "not found", "error"];
const asciiWord = /[A-Za-z0-9_]/;

/** `~r/^\s*(?:404|not found|error)\b/i`: the body starts with an error word. */
const startsWithErrorWord = (body: string): boolean => {
  const start = indexFrom(/[^\t\n\v\f\r ]/g, body, 0);
  if (start === -1) {
    return false;
  }
  const head = downcaseAscii(Str.slice(body, start, start + 10));
  return Arr.some(
    errorWords,
    (word) => Str.startsWith(head, word) && !asciiWord.test(body[start + word.length] ?? " "),
  );
};

/**
 * `obvious_error_document?/1`: an error title
 * (`<title[^>]*>[^<]*(?:404|not found|error)[^<]*<\/title>`) or an error
 * word at the start of the body.
 */
export const isObviousErrorDocument = (body: string): boolean =>
  tagTextContains(body, ["title"], errorWords, "title>") || startsWithErrorWord(body);

/** The value as an object, or an empty object: `Map.get(checkpoint, :observed, %{})`. */
export const jsonObjectOf = (
  value: JsonValue | null | undefined,
): Readonly<Record<string, JsonValue>> =>
  value !== undefined && value !== null && isJsonObject(value) ? value : {};

/** `html_error_page?/1`. */
export const isHtmlErrorPage = (body: string): boolean => isHtmlDocument(body);
