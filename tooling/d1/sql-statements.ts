/**
 * Splits SQLite text into statements for a D1 batch. The splitter knows the
 * parts of the SQLite grammar where a `;` does not end a statement:
 *
 * - a string literal (`'...'`, with `''` as a quote inside) and a quoted
 *   identifier (`"..."`, `` `...` ``, `[...]`);
 * - a comment (`-- ...` and `/* ... *\/`);
 * - the body of `CREATE TRIGGER`, from `BEGIN` to its `END`. A `CASE` in the
 *   body has its own `END`, so the splitter counts them.
 *
 * A statement keeps its text as written, without the final `;`. A part
 * with only white space and comments is no statement.
 */
import * as Option from "effect/Option";
import * as Str from "effect/String";

const WORD = /[A-Za-z_]/u;
const WORD_PART = /[A-Za-z0-9_$]/u;
const QUOTES: ReadonlySet<string> = new Set(["'", '"', "`"]);

const isEscapedQuote = (sql: string, index: number, close: string): boolean =>
  close !== "]" && sql[index + 1] === close;

/** The index after the quoted part that starts at `start` and ends with `close`. */
const skipQuoted = (sql: string, start: number, close: string): number => {
  let index = start + 1;
  while (index < sql.length) {
    if (sql[index] === close) {
      if (!isEscapedQuote(sql, index, close)) {
        return index + 1;
      }
      index += 1;
    }
    index += 1;
  }
  return sql.length;
};

/** True when the text holds something other than white space and comments. */
const hasCode = (text: string): boolean =>
  Str.trim(Str.replaceAll(/--[^\n]*|\/\*[\s\S]*?\*\//gu, "")(text)) !== "";

const skipUntil = (sql: string, from: number, delimiter: string): number =>
  Option.match(Str.indexOf(delimiter, from)(sql), {
    onNone: () => sql.length,
    onSome: (found) => found + delimiter.length,
  });

const skipComment = (sql: string, index: number): number | undefined => {
  const pair = Str.slice(index, index + 2)(sql);
  if (pair === "--") {
    return skipUntil(sql, index, "\n");
  }
  return pair === "/*" ? skipUntil(sql, index + 2, "*/") : undefined;
};

/** The index after a literal, a quoted name or a comment at `index`, or `undefined`. */
const skipNonCode = (sql: string, index: number): number | undefined => {
  const char = sql[index] ?? "";
  if (QUOTES.has(char)) {
    return skipQuoted(sql, index, char);
  }
  return char === "[" ? skipQuoted(sql, index, "]") : skipComment(sql, index);
};

/** The index after the word that starts at `index`. */
const wordEnd = (sql: string, index: number): number => {
  let stop = index + 1;
  while (stop < sql.length && WORD_PART.test(sql[stop] ?? "")) {
    stop += 1;
  }
  return stop;
};

/** Where the splitter is in a statement: before a trigger body, or in it at a CASE depth. */
type TriggerState =
  | { readonly _tag: "Statement"; readonly words: ReadonlyArray<string>; readonly trigger: boolean }
  | { readonly _tag: "Body"; readonly caseDepth: number };

const START: TriggerState = { _tag: "Statement", words: [], trigger: false };

type StatementState = Extract<TriggerState, { readonly _tag: "Statement" }>;
type BodyState = Extract<TriggerState, { readonly _tag: "Body" }>;

const startsTrigger = (words: ReadonlyArray<string>, word: string): boolean =>
  words[0] === "CREATE" && word === "TRIGGER";

const opensTriggerBody = (trigger: boolean, word: string): boolean => trigger && word === "BEGIN";

/** Before a trigger body. Only the first four words can make a statement a trigger. */
const inStatement = (state: StatementState, word: string): TriggerState => {
  const words = state.words.length < 4 ? [...state.words, word] : state.words;
  const trigger = state.trigger || startsTrigger(words, word);
  return opensTriggerBody(trigger, word)
    ? { _tag: "Body", caseDepth: 0 }
    : { _tag: "Statement", words, trigger };
};

/** In a trigger body. A CASE opens an END of its own; the other END closes the body. */
const inBody = (state: BodyState, word: string): TriggerState => {
  if (word === "CASE") {
    return { _tag: "Body", caseDepth: state.caseDepth + 1 };
  }
  if (word !== "END") {
    return state;
  }
  return state.caseDepth > 0
    ? { _tag: "Body", caseDepth: state.caseDepth - 1 }
    : { _tag: "Statement", words: ["END"], trigger: false };
};

/** The next state after a keyword. */
const afterWord = (state: TriggerState, word: string): TriggerState =>
  state._tag === "Statement" ? inStatement(state, word) : inBody(state, word);

const stepWord = (sql: string, index: number, state: TriggerState): [number, TriggerState] => {
  const stop = wordEnd(sql, index);
  // A word after a "." is a column or a table name, such as `NEW.end`, not a keyword.
  const nextState =
    sql[index - 1] === "." ? state : afterWord(state, Str.toUpperCase(Str.slice(index, stop)(sql)));
  return [stop, nextState];
};

interface Cursor {
  readonly statements: Array<string>;
  start: number;
  index: number;
  state: TriggerState;
}

const pushStatement = (sql: string, cursor: Cursor, stop: number): void => {
  const text = Str.trim(Str.slice(cursor.start, stop)(sql));
  if (hasCode(text)) {
    cursor.statements.push(text);
  }
  cursor.start = stop + 1;
  cursor.state = START;
};

const endsStatement = (char: string, state: TriggerState): boolean =>
  char === ";" && state._tag === "Statement";

const stepCode = (sql: string, cursor: Cursor): void => {
  const char = sql[cursor.index] ?? "";
  if (WORD.test(char)) {
    [cursor.index, cursor.state] = stepWord(sql, cursor.index, cursor.state);
    return;
  }
  if (endsStatement(char, cursor.state)) {
    pushStatement(sql, cursor, cursor.index);
  }
  cursor.index += 1;
};

export const splitStatements = (sql: string): ReadonlyArray<string> => {
  const cursor: Cursor = { statements: [], start: 0, index: 0, state: START };
  while (cursor.index < sql.length) {
    const skipped = skipNonCode(sql, cursor.index);
    if (skipped !== undefined) {
      cursor.index = skipped;
    } else {
      stepCode(sql, cursor);
    }
  }
  pushStatement(sql, cursor, sql.length);
  return cursor.statements;
};
