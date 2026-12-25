/**
 * The metadata that crawlers read from a page under methodology `2027-01`:
 * the robots directives and the JSON-LD scripts of the parsed document. An
 * element in a comment, in a script text or in a `template` is no metadata.
 */
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { CheckerRules } from "./checker-rules.ts";
import { downcase, trim } from "./elixir.ts";
import { jsonLdScripts } from "./html-metadata.ts";
import { type HtmlElement, type HtmlNode, parseDocument } from "./html/parser.ts";
import { getAttribute, isElement } from "./html/query.ts";
import { decodeJson, type JsonValue } from "./json.ts";
import { pushReversed } from "./stack.ts";

/** The elements with the tag, in document order, without the content of a `template`. */
const liveElements = (html: string, tag: string): ReadonlyArray<HtmlElement> => {
  const found: Array<HtmlElement> = [];
  const stack: Array<HtmlNode> = [];
  pushReversed(stack, parseDocument(html));
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (isElement(node)) {
      if (node.tag === tag) {
        found.push(node);
      }
      if (node.tag !== "template") {
        pushReversed(stack, node.children);
      }
    }
  }
  return found;
};

const attributeText = (element: HtmlElement, name: string): string =>
  trim(getAttribute(element, name) ?? "");

/** The `content` of each `<meta name="robots">` of the page. */
export const metaRobotsContents = (html: string): ReadonlyArray<string> =>
  Arr.flatMap(liveElements(html, "meta"), (meta) =>
    downcase(attributeText(meta, "name")) === "robots" ? [attributeText(meta, "content")] : [],
  );

// The rules whose value follows a colon. Another name before a colon is a crawler.
const valueRules: ReadonlySet<string> = new Set([
  "max-snippet",
  "max-image-preview",
  "max-video-preview",
  "unavailable_after",
]);
const namedPart = /^([A-Za-z*][\w.*-]*)[\t ]*:(.*)$/s;

/** One part of an `X-Robots-Tag` value: a directive, after the name of a crawler or without it. */
interface HeaderPart {
  readonly crawler: string | undefined;
  readonly directive: string;
}

const headerPart = (part: string): HeaderPart => {
  const text = trim(part);
  const [, name = "", directive = ""] = namedPart.exec(text) ?? [];
  const crawler = downcase(name);
  return crawler === "" || valueRules.has(crawler)
    ? { crawler: undefined, directive: text }
    : { crawler, directive: trim(directive) };
};

/**
 * The directives of an `X-Robots-Tag` value that apply to every crawler.
 * `otherbot: noindex, nofollow` names a crawler: its directives apply to that
 * crawler only, up to the next name.
 */
export const generalRobotsDirectives = (value: string): ReadonlyArray<string> => {
  let current = "*";
  return Arr.flatMap(Arr.map(Str.split(value, ","), headerPart), ({ crawler, directive }) => {
    current = crawler ?? current;
    return current === "*" && directive !== "" ? [directive] : [];
  });
};

/** `application/ld+json` in any case. A media type can have parameters, such as a profile. */
const isJsonLdType = (type: string): boolean =>
  downcase(trim(Str.split(type, ";")[0])) === "application/ld+json";

/** The text of each JSON-LD script of the page, in page order. */
export const jsonLdTexts = (html: string): ReadonlyArray<string> =>
  Arr.flatMap(liveElements(html, "script"), (script) =>
    isJsonLdType(getAttribute(script, "type") ?? "")
      ? [
          Arr.join(
            Arr.filter(script.children, (child) => typeof child === "string"),
            "",
          ),
        ]
      : [],
  );

/** The JSON-LD of a page. */
export interface PageJsonLd {
  /** The blocks that decode as JSON. */
  readonly blocks: ReadonlyArray<JsonValue>;
  /** The positions, from 1, of the blocks that have text but are not JSON. */
  readonly broken: ReadonlyArray<number>;
}

const pageScripts = (html: string, rule: CheckerRules["pageMetadata"]): ReadonlyArray<string> => {
  switch (rule) {
    case "patterns":
      return jsonLdScripts(html);
    case "document":
      return jsonLdTexts(html);
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/** The JSON-LD blocks of a page under the rule of the version. */
export const pageJsonLd = (html: string, rule: CheckerRules["pageMetadata"]): PageJsonLd => {
  const blocks: Array<JsonValue> = [];
  const broken: Array<number> = [];
  Arr.forEach(pageScripts(html, rule), (script, index) => {
    const decoded = decodeJson(script);
    if (Result.isSuccess(decoded)) {
      blocks.push(decoded.success);
    } else if (trim(script) !== "") {
      broken.push(index + 1);
    }
  });
  return { blocks, broken };
};
