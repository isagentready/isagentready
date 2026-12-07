/**
 * A parser for the subset of the gettext PO format that `mix gettext.extract`
 * writes: comments, `msgctxt`, `msgid`, `msgid_plural`, `msgstr` and
 * `msgstr[n]`, each with continuation lines.
 */

export type PoEntry = {
  readonly context: string | null;
  readonly msgid: string;
  readonly plural: string | null;
  /** One form for a singular entry. One form per plural index for a plural entry. */
  readonly forms: ReadonlyArray<string>;
};

type PoParseResult =
  | { readonly ok: true; readonly entries: ReadonlyArray<PoEntry> }
  | { readonly ok: false; readonly error: string };

type Field = "msgctxt" | "msgid" | "msgid_plural" | number;

type State = {
  readonly entries: Array<PoEntry>;
  context: string | null;
  msgid: string | null;
  plural: string | null;
  forms: Array<string>;
  field: Field | null;
};

const escapes: Readonly<Record<string, string>> = {
  n: "\n",
  t: "\t",
  r: "\r",
  '"': '"',
  "\\": "\\",
};

/** Decodes the body of a quoted PO string. Returns null for an unknown escape. */
const unquote = (quoted: string): string | null => {
  let result = "";
  let escaped = false;
  for (const char of quoted) {
    const decoded = escaped ? escapes[char] : char === "\\" ? "" : char;
    if (decoded === undefined) {
      return null;
    }
    result += decoded;
    escaped = !escaped && char === "\\";
  }
  return escaped ? null : result;
};

const keywordPattern = /^(msgctxt|msgid_plural|msgid|msgstr)(?:\[(\d+)\])?\s+"(.*)"\s*$/;
const continuationPattern = /^"(.*)"\s*$/;

/** Ends the current entry. The header entry (empty msgid) is left out. */
const flush = (state: State): void => {
  if (state.msgid !== null && state.msgid !== "") {
    state.entries.push({
      context: state.context,
      msgid: state.msgid,
      plural: state.plural,
      forms: state.forms,
    });
  }
  state.context = null;
  state.msgid = null;
  state.plural = null;
  state.forms = [];
  state.field = null;
};

const append = (state: State, field: Field, text: string): void => {
  if (typeof field === "number") {
    state.forms[field] = (state.forms[field] ?? "") + text;
  } else if (field === "msgctxt") {
    state.context = (state.context ?? "") + text;
  } else if (field === "msgid") {
    state.msgid = (state.msgid ?? "") + text;
  } else {
    state.plural = (state.plural ?? "") + text;
  }
};

const toField = (keyword: string, index: string | undefined): Field =>
  keyword === "msgctxt" || keyword === "msgid" || keyword === "msgid_plural"
    ? keyword
    : Number(index ?? "0");

type Line =
  | { readonly kind: "separator" }
  | { readonly kind: "keyword"; readonly field: Field; readonly body: string }
  | { readonly kind: "continuation"; readonly body: string }
  | { readonly kind: "invalid" };

const classify = (line: string): Line => {
  if (line === "" || line.startsWith("#")) {
    return { kind: "separator" };
  }
  const keyword = keywordPattern.exec(line);
  if (keyword !== null) {
    return {
      kind: "keyword",
      field: toField(keyword[1] ?? "", keyword[2]),
      body: keyword[3] ?? "",
    };
  }
  const continuation = continuationPattern.exec(line);
  return continuation === null
    ? { kind: "invalid" }
    : { kind: "continuation", body: continuation[1] ?? "" };
};

/** A new msgctxt or msgid after the msgstr of the previous entry starts a new entry. */
const startsEntry = (state: State, field: Field): boolean =>
  (field === "msgctxt" || field === "msgid") && state.forms.length > 0;

const readText = (state: State, field: Field, body: string): string | null => {
  const text = unquote(body);
  if (text === null) {
    return "Unknown escape";
  }
  append(state, field, text);
  return null;
};

/** Handles one line. Returns an error message for a line that is not PO syntax. */
const readLine = (state: State, line: string): string | null => {
  const parsed = classify(line);
  switch (parsed.kind) {
    case "separator":
      if (state.forms.length > 0) {
        flush(state);
      }
      return null;
    case "keyword":
      if (startsEntry(state, parsed.field)) {
        flush(state);
      }
      state.field = parsed.field;
      return readText(state, parsed.field, parsed.body);
    case "continuation":
      return state.field === null
        ? `Unexpected content: ${line}`
        : readText(state, state.field, parsed.body);
    case "invalid":
      return `Unexpected content: ${line}`;
    default: {
      const unhandled: never = parsed;
      return unhandled;
    }
  }
};

/** Parses a PO file. The header entry and obsolete entries (`#~`) are left out of the result. */
export const parsePo = (source: string): PoParseResult => {
  const state: State = {
    entries: [],
    context: null,
    msgid: null,
    plural: null,
    forms: [],
    field: null,
  };
  for (const [index, rawLine] of source.split(/\r?\n/).entries()) {
    const error = readLine(state, rawLine.trim());
    if (error !== null) {
      return { ok: false, error: `${error} on line ${index + 1}` };
    }
  }
  flush(state);
  return { ok: true, entries: state.entries };
};
