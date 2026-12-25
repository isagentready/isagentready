/**
 * Port of `ResponseAuthenticity.parse_sitemap/1`: a sitemap body without DTDs
 * or entities, read as `SweetXml.parse(body, dtd: :none)` and the XPath
 * queries of the Elixir module read it.
 *
 * The reader accepts the documents that `xmerl_scan` accepts. These rules
 * were measured against `xmerl` on OTP 29:
 *
 * - An optional byte order mark, then an optional XML declaration at the very
 *   start. The declaration needs `version`, and may have `encoding` and
 *   `standalone`, in that order.
 * - `encoding="utf-8"` (any case) reads the text as it is. A Latin-1 family
 *   name (`iso-8859-*`, `latin1`, `ascii`, `us-ascii`) makes `xmerl` read each
 *   UTF-8 byte as one character. Any other name is an error.
 * - Comments, processing instructions and whitespace may come before the
 *   root. After the root, `xmerl` reads comments, processing instructions and
 *   whitespace, and ignores the rest of the input.
 * - Only the five predefined entities and character references are known.
 *   A character reference to CR gives LF, as in `xmerl`.
 * - `string(./loc)` joins the direct text children of the first `loc` child.
 *   A comment, a processing instruction or an element ends a text node. A
 *   CDATA section joins the text around it.
 * - `xmerl` drops the literal whitespace right after a comment in content.
 * - `local-name()` of `prefix:name` is `name` when both parts are non-empty.
 *
 * The reader is iterative and reads each character a bounded number of
 * times, so the time is linear in the input. Each regex is sticky and has no
 * nested quantifier.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { byteSize, downcase, trim } from "./elixir.ts";
import { indexFrom } from "./text-scan.ts";
import { encodeUtf8 } from "./utf8.ts";

export type SitemapError =
  | "unsafe_xml_declaration"
  | "sitemap_entry_limit_exceeded"
  | "sitemap_too_large"
  | "invalid_xml"
  | "empty_sitemap"
  | "invalid_sitemap_root";

export interface SitemapEntry {
  readonly loc: string;
  readonly lastmod: string;
}

export type ParsedSitemap =
  | { readonly kind: "urlset"; readonly entries: ReadonlyArray<SitemapEntry> }
  | { readonly kind: "index"; readonly children: ReadonlyArray<string> };

export type SitemapParse =
  | { readonly ok: true; readonly sitemap: ParsedSitemap }
  | { readonly ok: false; readonly reasons: ReadonlyArray<SitemapError> };

/** The most that the scanner reads of one sitemap, also after it unpacks a gzip file. */
export interface SitemapLimits {
  readonly bytes: number;
  readonly entries: number;
  /** The size of a body, to compare with `bytes`. */
  readonly sizeOf: (body: string) => number;
}

/** The limits of the Elixir module. */
export const elixirSitemapLimits: SitemapLimits = {
  bytes: 1_000_000,
  entries: 1_000,
  sizeOf: byteSize,
};

/**
 * The entry limit of the sitemap protocol, and the most bytes that the
 * fetcher gives (`maxBodySize`). The protocol allows 50 MB, so a larger file
 * can be valid. The fetcher and the gzip reader count the bytes. A byte that
 * is not UTF-8 becomes a character of three bytes, so the body counts in
 * characters here: a small file never counts as a large one.
 */
export const protocolSitemapLimits: SitemapLimits = {
  bytes: 2_000_000,
  entries: 50_000,
  sizeOf: (body) => body.length,
};

interface XmlElement {
  readonly name: string;
  /** Child elements and text nodes in document order. */
  readonly children: Array<XmlElement | string>;
  /**
   * After a comment, an instruction or a child element, `xmerl` starts a new
   * text node at each reference and around each CDATA section.
   */
  split: boolean;
}

// ── Lexical classes ───────────────────────────────────────────────────────

const nameStart =
  "A-Za-z_:\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}";
const nameRest = `${nameStart}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F\\u2040`;
const namePattern = new RegExp(`[${nameStart}][${nameRest}]*`, "uy");
const spacePattern = /[ \t\r\n]+/y;
// XML 1.0 `Char` without `<`, `&` and `]`. Strings keep the escapes readable: a formatter must not turn them into raw characters.
const xmlChars = "\\t\\n\\r\\u0020-\\uD7FF\\uE000-\\uFFFD\\u{10000}-\\u{10FFFF}";
const plainTextPattern = new RegExp(
  "[\\t\\n\\r\\u0020-\\u0025\\u0027-\\u003B\\u003D-\\u005C\\u005E-\\uD7FF\\uE000-\\uFFFD\\u{10000}-\\u{10FFFF}]+",
  "uy",
);
const charPattern = new RegExp(`^[${xmlChars}]*$`, "u");
const referencePattern = /&(?:#([0-9]+)|#x([0-9A-Fa-f]+)|([A-Za-z_:][A-Za-z0-9_:.-]*));/y;
const versionPattern = /^[A-Za-z0-9_.:-]*$/;
const latinEncoding = /^(?:iso[-_]8859-[0-9]+|latin1|ascii|us-ascii|iso-10646-utf-1)$/;

const predefined: ReadonlyMap<string, string> = new Map([
  ["lt", "<"],
  ["gt", ">"],
  ["amp", "&"],
  ["apos", "'"],
  ["quot", '"'],
]);

const isXmlCodePoint = (code: number): boolean =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code <= 0xd7ff) ||
  (code >= 0xe000 && code <= 0xfffd) ||
  (code >= 0x10000 && code <= 0x10ffff);

/** The text of a reference, or `undefined` for an unknown entity or an invalid character. */
const referenceText = (match: RegExpExecArray): string | undefined => {
  const decimal = match[1];
  const hex = match[2];
  if (decimal === undefined && hex === undefined) {
    return predefined.get(match[3] ?? "");
  }
  const code =
    decimal === undefined ? Number.parseInt(hex ?? "", 16) : Number.parseInt(decimal, 10);
  if (!isXmlCodePoint(code)) {
    return undefined;
  }
  return code === 0xd ? "\n" : String.fromCodePoint(code);
};

/** `local-name()`: the part after the first colon when both parts are non-empty. */
const localName = (name: string): string => {
  const colon = indexFrom(/:/g, name, 0);
  return colon > 0 && colon < name.length - 1 ? Str.slice(name, colon + 1) : name;
};

/** Each UTF-8 byte of `text` as one character: how `xmerl` reads a Latin-1 document. */
const latinView = (text: string): string => {
  let output = "";
  for (const byte of encodeUtf8(text)) {
    output += String.fromCharCode(byte);
  }
  return output;
};

const validStandalone = (value: string | undefined): boolean =>
  value === undefined || value === "yes" || value === "no";

/** UTF-8, or a Latin-1 family name. Any other encoding is an error in `xmerl`. */
const knownEncoding = (value: string | undefined): boolean =>
  value === undefined || downcase(value) === "utf-8" || latinEncoding.test(downcase(value));

// ── Reader ────────────────────────────────────────────────────────────────

class InvalidXml {
  readonly _tag = "InvalidXml";
}

const invalid = new InvalidXml();

class XmlReader {
  private position = 0;
  private readonly input: string;

  constructor(input: string) {
    this.input = input;
  }

  /** The root element, or `invalid`. */
  readonly read = (): XmlElement | InvalidXml => {
    if (!this.readProlog() || !this.startsWith("<") || this.startsWith("<!")) {
      return invalid;
    }
    const root = this.readElement();
    if (root instanceof InvalidXml) {
      return invalid;
    }
    // `xmerl` reads comments, processing instructions and whitespace after the root.
    return this.readMisc() ? root : invalid;
  };

  /** The byte order mark, the declaration and the misc items before the root. */
  private readonly readProlog = (): boolean => {
    if (Str.startsWith(this.input, "\uFEFF")) {
      this.position = 1;
    }
    const declared =
      this.startsWith("<?xml") && this.isDeclarationEnd(this.position + 5)
        ? this.readDeclaration()
        : true;
    return !(declared instanceof InvalidXml) && this.readMisc();
  };

  private readonly startsWith = (text: string): boolean =>
    Str.startsWith(Str.slice(this.input, this.position, this.position + text.length), text);

  private readonly isDeclarationEnd = (index: number): boolean => {
    const next = this.input[index];
    return next === " " || next === "\t" || next === "\r" || next === "\n" || next === "?";
  };

  private readonly skipSpace = (): boolean => {
    spacePattern.lastIndex = this.position;
    if (spacePattern.exec(this.input) === null) {
      return false;
    }
    this.position = spacePattern.lastIndex;
    return true;
  };

  private readonly readName = (): string | undefined => {
    namePattern.lastIndex = this.position;
    const match = namePattern.exec(this.input);
    if (match === null) {
      return undefined;
    }
    this.position = namePattern.lastIndex;
    return match[0];
  };

  /**
   * A quoted value. An attribute value expands its references. A declaration
   * value stays raw, so a reference there fails the declaration checks.
   */
  private readonly readQuoted = (expand: boolean): string | undefined => {
    const quote = this.input[this.position];
    if (quote !== '"' && quote !== "'") {
      return undefined;
    }
    const end = indexFrom(quote === '"' ? /"/g : /'/g, this.input, this.position + 1);
    if (end < 0) {
      return undefined;
    }
    const raw = Str.slice(this.input, this.position + 1, end);
    this.position = end + 1;
    if (Str.includes(raw, "<") || !charPattern.test(raw)) {
      return undefined;
    }
    return expand ? this.expand(raw) : raw;
  };

  /** Replaces the references of an attribute value. Returns `undefined` for a bad reference. */
  private readonly expand = (raw: string): string | undefined => {
    let output = "";
    let index = 0;
    while (index < raw.length) {
      const amp = indexFrom(/&/g, raw, index);
      if (amp < 0) {
        return output + Str.slice(raw, index);
      }
      referencePattern.lastIndex = amp;
      const match = referencePattern.exec(raw);
      const text = match === null ? undefined : referenceText(match);
      if (text === undefined) {
        return undefined;
      }
      output += Str.slice(raw, index, amp) + text;
      index = referencePattern.lastIndex;
    }
    return output;
  };

  /** `version`, then optional `encoding` and `standalone`, in that order. */
  private readonly readDeclaration = (): true | InvalidXml => {
    this.position += 5;
    const pseudo: Array<readonly [string, string]> = [];
    while (true) {
      const spaced = this.skipSpace();
      if (this.startsWith("?>")) {
        this.position += 2;
        break;
      }
      const name = spaced ? this.readName() : undefined;
      this.skipSpace();
      if (name === undefined || this.input[this.position] !== "=") {
        return invalid;
      }
      this.position += 1;
      this.skipSpace();
      const value = this.readQuoted(false);
      if (value === undefined) {
        return invalid;
      }
      pseudo.push([name, value]);
    }
    return this.checkDeclaration(pseudo);
  };

  private readonly checkDeclaration = (
    pseudo: ReadonlyArray<readonly [string, string]>,
  ): true | InvalidXml => {
    const names = Arr.join(
      Arr.map(pseudo, ([name]) => name),
      " ",
    );
    if (!/^version(?: encoding)?(?: standalone)?$/.test(names)) {
      return invalid;
    }
    const values = new Map(pseudo);
    return versionPattern.test(values.get("version") ?? "") &&
      validStandalone(values.get("standalone")) &&
      knownEncoding(values.get("encoding"))
      ? true
      : invalid;
  };

  /** Whitespace, comments and processing instructions. */
  private readonly readMisc = (): boolean => {
    while (true) {
      this.skipSpace();
      if (this.startsWith("<!--")) {
        if (!this.readComment()) {
          return false;
        }
      } else if (this.startsWith("<?")) {
        if (!this.readProcessingInstruction()) {
          return false;
        }
      } else {
        return true;
      }
    }
  };

  private readonly readComment = (): boolean => {
    const end = indexFrom(/--/g, this.input, this.position + 4);
    if (end < 0 || this.input[end + 2] !== ">") {
      return false;
    }
    const body = Str.slice(this.input, this.position + 4, end);
    this.position = end + 3;
    return charPattern.test(body) && !Str.endsWith(body, "-");
  };

  private readonly readProcessingInstruction = (): boolean => {
    this.position += 2;
    const target = this.readName();
    // `xmerl` rejects each target that starts with `xml` in any case, except `xml-stylesheet`.
    if (
      target === undefined ||
      (Str.startsWith(downcase(target), "xml") && target !== "xml-stylesheet")
    ) {
      return false;
    }
    const end = indexFrom(/\?>/g, this.input, this.position);
    if (end < 0) {
      return false;
    }
    const body = Str.slice(this.input, this.position, end);
    this.position = end + 2;
    return (body === "" || /^[ \t\r\n]/.test(body)) && charPattern.test(body);
  };

  /** A start tag. Returns the name and whether the tag closes itself. */
  private readonly readStartTag = ():
    | { readonly name: string; readonly empty: boolean }
    | InvalidXml => {
    this.position += 1;
    const name = this.readName();
    if (name === undefined) {
      return invalid;
    }
    const seen = new Set<string>();
    while (true) {
      const spaced = this.skipSpace();
      if (this.startsWith("/>") || this.startsWith(">")) {
        const empty = this.startsWith("/>");
        this.position += empty ? 2 : 1;
        return { name, empty };
      }
      if (!spaced || !this.readAttribute(seen)) {
        return invalid;
      }
    }
  };

  /** `name = "value"`. A repeated name is an error. */
  private readonly readAttribute = (seen: Set<string>): boolean => {
    const attribute = this.readName();
    if (attribute === undefined || seen.has(attribute)) {
      return false;
    }
    seen.add(attribute);
    this.skipSpace();
    if (this.input[this.position] !== "=") {
      return false;
    }
    this.position += 1;
    this.skipSpace();
    return this.readQuoted(true) !== undefined;
  };

  private readonly readEndTag = (expected: string): boolean => {
    this.position += 2;
    const name = this.readName();
    this.skipSpace();
    if (name !== expected || this.input[this.position] !== ">") {
      return false;
    }
    this.position += 1;
    return true;
  };

  /**
   * Character data with references, until the next markup, into the pending
   * text of `parent`. Returns `false` when the data is invalid.
   */
  private readonly readText = (parent: XmlElement, pending: { text: string }): boolean => {
    while (this.position < this.input.length && this.input[this.position] !== "<") {
      const piece = this.readTextPiece();
      if (piece === undefined) {
        return false;
      }
      if (piece.reference && parent.split) {
        this.flush(parent, pending);
      }
      pending.text += piece.text;
    }
    return true;
  };

  /** A run of plain characters, a `]` that does not start `]]>`, or a reference. */
  private readonly readTextPiece = ():
    | { readonly text: string; readonly reference: boolean }
    | undefined => {
    plainTextPattern.lastIndex = this.position;
    const plain = plainTextPattern.exec(this.input);
    if (plain !== null) {
      this.position = plainTextPattern.lastIndex;
      return { text: plain[0], reference: false };
    }
    if (this.startsWith("]")) {
      this.position += 1;
      return this.startsWith("]>") ? undefined : { text: "]", reference: false };
    }
    referencePattern.lastIndex = this.position;
    const match = this.startsWith("&") ? referencePattern.exec(this.input) : null;
    const text = match === null ? undefined : referenceText(match);
    if (text === undefined) {
      return undefined;
    }
    this.position = referencePattern.lastIndex;
    return { text, reference: true };
  };

  private readonly readCdata = (): string | undefined => {
    const end = indexFrom(/\]\]>/g, this.input, this.position + 9);
    if (end < 0) {
      return undefined;
    }
    const body = Str.slice(this.input, this.position + 9, end);
    this.position = end + 3;
    return charPattern.test(body) ? body : undefined;
  };

  /** One markup item inside content. Returns `false` when the input is invalid. */
  private readonly readMarkup = (stack: Array<XmlElement>, pending: { text: string }): boolean => {
    const parent = stack[stack.length - 1];
    if (parent === undefined) {
      return false;
    }
    if (this.startsWith("<![CDATA[")) {
      return this.readContentCdata(parent, pending);
    }
    this.flush(parent, pending);
    if (this.startsWith("<!--") || this.startsWith("<?")) {
      parent.split = true;
      return this.readContentMisc();
    }
    if (this.startsWith("</")) {
      const closed = this.readEndTag(parent.name);
      if (closed) {
        stack.pop();
      }
      return closed;
    }
    return !this.startsWith("<!") && this.readChildElement(parent, stack);
  };

  /** A CDATA section joins the text, or is its own text node in a split element. */
  private readonly readContentCdata = (parent: XmlElement, pending: { text: string }): boolean => {
    const text = this.readCdata();
    if (text === undefined) {
      return false;
    }
    if (parent.split) {
      this.flush(parent, pending);
    }
    pending.text += text;
    if (parent.split) {
      this.flush(parent, pending);
    }
    return true;
  };

  /** A comment or an instruction in content. `xmerl` drops the literal whitespace after a comment. */
  private readonly readContentMisc = (): boolean => {
    if (this.startsWith("<?")) {
      return this.readProcessingInstruction();
    }
    const read = this.readComment();
    this.skipSpace();
    return read;
  };

  private readonly readChildElement = (parent: XmlElement, stack: Array<XmlElement>): boolean => {
    const tag = this.readStartTag();
    if (tag instanceof InvalidXml) {
      return false;
    }
    const element: XmlElement = { name: tag.name, children: [], split: false };
    parent.split = true;
    parent.children.push(element);
    if (!tag.empty) {
      stack.push(element);
    }
    return true;
  };

  private readonly flush = (parent: XmlElement, pending: { text: string }): void => {
    if (pending.text !== "") {
      parent.children.push(pending.text);
      pending.text = "";
    }
  };

  private readonly readElement = (): XmlElement | InvalidXml => {
    const tag = this.readStartTag();
    if (tag instanceof InvalidXml) {
      return invalid;
    }
    const root: XmlElement = { name: tag.name, children: [], split: false };
    if (tag.empty) {
      return root;
    }
    const stack: Array<XmlElement> = [root];
    const pending = { text: "" };
    while (stack.length > 0) {
      if (this.position >= this.input.length) {
        return invalid;
      }
      if (this.input[this.position] === "<") {
        if (!this.readMarkup(stack, pending)) {
          return invalid;
        }
      } else {
        const parent = stack[stack.length - 1];
        if (parent === undefined || !this.readText(parent, pending)) {
          return invalid;
        }
      }
    }
    return root;
  };
}

// ── Queries ───────────────────────────────────────────────────────────────

/**
 * `//*[local-name()='name']` as `xmerl_xpath` evaluates it: for each element in
 * document order, its matching children. The result is grouped by parent, so
 * a nested match comes after the later children of an outer parent. The root
 * element is not a candidate: its local name is `urlset` or `sitemapindex`.
 */
const descendantsNamed = (root: XmlElement, name: string): ReadonlyArray<XmlElement> =>
  Arr.flatMap(elements(root), (element) => childElementsNamed(element, name));

/** The elements of the tree in document order, the root first. */
const elements = (root: XmlElement): ReadonlyArray<XmlElement> => {
  const output: Array<XmlElement> = [];
  const stack: Array<XmlElement> = [root];
  while (stack.length > 0) {
    const element = stack.pop();
    if (element !== undefined) {
      output.push(element);
      for (let index = element.children.length - 1; index >= 0; index -= 1) {
        const child = element.children[index];
        if (typeof child !== "string" && child !== undefined) {
          stack.push(child);
        }
      }
    }
  }
  return output;
};

const childElementsNamed = (element: XmlElement, name: string): ReadonlyArray<XmlElement> =>
  Arr.filter(
    element.children,
    (child): child is XmlElement => typeof child !== "string" && localName(child.name) === name,
  );

const textChildren = (element: XmlElement): ReadonlyArray<string> =>
  Arr.filter(element.children, (child): child is string => typeof child === "string");

/** `string(./*[local-name()='name'])`: the direct text of the first matching child. */
const childString = (element: XmlElement, name: string): string => {
  const first = childElementsNamed(element, name)[0];
  return first === undefined ? "" : Arr.join(textChildren(first), "");
};

// `@sitemap_entry_pattern`. A name run follows each `<`, and `<` is not a name character, so the runs do not overlap.
const entryPattern = /<(?:[A-Za-z_][A-Za-z0-9_.-]*:)?(?:url|sitemap)(?=[\t\n\v\f\r />])/g;

/** `within_entry_limit?/1`: counts entry tags and stops after the limit. */
const withinEntryLimit = (body: string, limit: number): boolean => {
  entryPattern.lastIndex = 0;
  let count = 0;
  while (count <= limit && entryPattern.exec(body) !== null) {
    count += 1;
  }
  return count <= limit;
};

/**
 * The `xmerl` view of the body: line ends normalized to LF, and the Latin-1
 * view when the declaration asks for it.
 */
const documentView = (input: string): string => {
  const body = Str.replace(input, /\r\n?/g, "\n");
  const start = Str.startsWith(body, "\uFEFF") ? 1 : 0;
  // The declaration ends at the first `?>`, at any length.
  const close = Str.startsWith(Str.slice(body, start), "<?xml")
    ? indexFrom(/\?>/g, body, start)
    : -1;
  const declaration =
    close === -1
      ? null
      : /^<\?xml[ \t\n][\s\S]*?encoding[ \t\n]*=[ \t\n]*["']([^"']*)["']/.exec(
          Str.slice(body, start, close),
        );
  const encoding = declaration === null ? undefined : downcase(declaration[1] ?? "");
  return encoding !== undefined && latinEncoding.test(encoding) ? latinView(body) : body;
};

const readSitemap = (root: XmlElement): SitemapParse => {
  const rootName = localName(root.name);
  if (rootName === "urlset") {
    const entries = Arr.map(descendantsNamed(root, "url"), (element): SitemapEntry => ({
      loc: trim(childString(element, "loc")),
      lastmod: trim(childString(element, "lastmod")),
    }));
    return entries.length === 0
      ? { ok: false, reasons: ["empty_sitemap"] }
      : { ok: true, sitemap: { kind: "urlset", entries } };
  }
  if (rootName === "sitemapindex") {
    const children = Arr.map(
      Arr.flatMap(descendantsNamed(root, "sitemap"), (element) =>
        Arr.flatMap(childElementsNamed(element, "loc"), textChildren),
      ),
      trim,
    );
    return children.length === 0
      ? { ok: false, reasons: ["empty_sitemap"] }
      : { ok: true, sitemap: { kind: "index", children } };
  }
  return { ok: false, reasons: ["invalid_sitemap_root"] };
};

/**
 * `ResponseAuthenticity.parse_sitemap/1`: parses a sitemap body without DTDs
 * or entities, within the entry and size limits of checkpoint 1.3.
 */
export const parseSitemap = (
  body: string,
  limits: SitemapLimits = elixirSitemapLimits,
): SitemapParse => {
  if (limits.sizeOf(body) > limits.bytes) {
    return { ok: false, reasons: ["sitemap_too_large"] };
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(body)) {
    return { ok: false, reasons: ["unsafe_xml_declaration"] };
  }
  if (!withinEntryLimit(body, limits.entries)) {
    return { ok: false, reasons: ["sitemap_entry_limit_exceeded"] };
  }
  const root = new XmlReader(documentView(body)).read();
  return root instanceof InvalidXml ? { ok: false, reasons: ["invalid_xml"] } : readSitemap(root);
};
