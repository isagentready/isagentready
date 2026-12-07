/**
 * Port of `NimbleCSV.RFC4180` parsing with `skip_headers: false`, as a push
 * parser: a caller gives the text in parts, and the parser gives each row
 * when it ends. A whole text and a stream of chunks have the same rules.
 *
 * - A field is separated by `,`. A row ends at `\r\n` or `\n`. A lone `\r`
 *   stays in the field.
 * - A field that starts with `"` is escaped: `""` is one quote, and the
 *   closing quote must be followed by `,`, a row end or the end of the text.
 * - A quote inside an unescaped field and an escape without its closing
 *   quote are errors (`NimbleCSV.ParseError`).
 * - The end of the text after a row end adds no empty row. An empty text has
 *   no rows.
 *
 * The parser reads each character once. A test compares it with NimbleCSV
 * on generated texts.
 */
import * as Option from "effect/Option";

/**
 * The state between two parts:
 * - `row`: at the start of a row.
 * - `field`: at the start of a field after a separator.
 * - `plain`: in an unescaped field.
 * - `plainCr`: in an unescaped field, after a `\r`.
 * - `escaped`: in an escaped field.
 * - `quote`: in an escaped field, after a quote.
 * - `quoteCr`: after the closing quote and a `\r`.
 */
type Mode = "row" | "field" | "plain" | "plainCr" | "escaped" | "quote" | "quoteCr";

/** What the caller does with a row: go on, or stop the parse. */
export type RowVerdict = "continue" | "stop";

interface CsvParser {
  /** Parses the next part. `false` when the text is not valid CSV or a row callback stopped. */
  readonly push: (part: string) => boolean;
  /** Ends the text. `false` when the text is not valid CSV or a row callback stopped. */
  readonly end: () => boolean;
}

/** A push parser that gives each row to `onRow`. */
export const makeCsvParser = (onRow: (row: ReadonlyArray<string>) => RowVerdict): CsvParser => {
  let mode: Mode = "row";
  let fields: Array<string> = [];
  let field = "";
  let failed = false;

  const closeField = (): void => {
    fields.push(field);
    field = "";
  };

  const closeRow = (): boolean => {
    closeField();
    const row = fields;
    fields = [];
    mode = "row";
    return onRow(row) === "continue";
  };

  /** One character outside an escape: a separator, a row end, a `\r` or text. */
  const plainCharacter = (character: string): boolean => {
    if (character === ",") {
      closeField();
      mode = "field";
      return true;
    }
    if (character === "\n") {
      return closeRow();
    }
    if (character === "\r") {
      mode = "plainCr";
      return true;
    }
    if (character === '"') {
      return false;
    }
    field += character;
    mode = "plain";
    return true;
  };

  /** One character after a quote in an escaped field. */
  const quoteCharacter = (character: string): boolean => {
    if (character === '"') {
      field += '"';
      mode = "escaped";
      return true;
    }
    if (character === ",") {
      closeField();
      mode = "field";
      return true;
    }
    if (character === "\n") {
      return closeRow();
    }
    if (character === "\r") {
      mode = "quoteCr";
      return true;
    }
    return false;
  };

  /** A character at the start of a row or a field: a quote opens an escape. */
  const startCharacter = (character: string): boolean => {
    if (character === '"') {
      mode = "escaped";
      return true;
    }
    return plainCharacter(character);
  };

  const steps: Readonly<Record<Mode, (character: string) => boolean>> = {
    row: startCharacter,
    field: startCharacter,
    plain: plainCharacter,
    plainCr: (character) => {
      if (character === "\n") {
        return closeRow();
      }
      field += "\r";
      return plainCharacter(character);
    },
    escaped: (character) => {
      if (character === '"') {
        mode = "quote";
      } else {
        field += character;
      }
      return true;
    },
    quote: quoteCharacter,
    quoteCr: (character) => character === "\n" && closeRow(),
  };

  const push = (part: string): boolean => {
    for (const character of part) {
      if (failed) {
        return false;
      }
      failed = !steps[mode](character);
    }
    return !failed;
  };

  const end = (): boolean => {
    if (failed) {
      return false;
    }
    switch (mode) {
      case "row":
        return true;
      case "plainCr":
        field += "\r";
        return closeRow();
      case "escaped":
      case "quoteCr":
        return false;
      case "field":
      case "plain":
      case "quote":
        return closeRow();
    }
  };

  return { push, end };
};

/** The rows of a whole CSV text, or `None` for a text that NimbleCSV refuses. */
export const parseCsv = (text: string): Option.Option<ReadonlyArray<ReadonlyArray<string>>> => {
  const rows: Array<ReadonlyArray<string>> = [];
  const parser = makeCsvParser((row) => {
    rows.push(row);
    return "continue";
  });
  return parser.push(text) && parser.end() ? Option.some(rows) : Option.none();
};
