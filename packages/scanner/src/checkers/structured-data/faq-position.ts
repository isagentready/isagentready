/**
 * Where the texts of FAQ schema stand in the visible FAQ text.
 *
 * Checkpoint 2.7 finds each question and each answer of the schema in the
 * visible text. That alone also accepts a schema that swaps two answers, and
 * the answer `0 euros.` for the visible `100 euros.`. This module checks that
 * a text does not start or end inside a word, and that each answer belongs to
 * its question.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { unicodeSpace } from "../../regex.ts";
import { type Occurrence, substringOccurrences } from "./substrings.ts";

/** A text without spaces that remembers where the spaces were. */
export interface Passage {
  readonly text: string;
  /** `1` at each position of `text` with a space or the border of a text node. */
  readonly breaks: Uint8Array;
}

const spaces = new RegExp(`${unicodeSpace}+`, "u");
/** The characters that a browser does not show, for example a direction mark. */
export const invisible = /\p{Default_Ignorable_Code_Point}/gu;
/**
 * A space that groups the digits of one number, as in `1 000`. A normal space
 * can divide two numbers. A group has at most three digits, so the space in
 * `2026 100 euros` divides two numbers.
 */
const digitGroupSpace = /(?<=(?<!\p{Nd})\p{Nd}{1,3})[\u00a0\u2009\u202f](?=\p{Nd}{3}(?!\p{Nd}))/gu;

/** The passage of a list of text nodes. `matchText` is the match text of one word. */
export const passageOf = (
  parts: ReadonlyArray<string>,
  matchText: (word: string) => string,
): Passage => {
  const words = Arr.flatMap(parts, (part) =>
    Arr.map(
      Str.split(Str.replace(Str.replace(part, invisible, ""), digitGroupSpace, ""), spaces),
      matchText,
    ),
  );
  const text = Arr.join(words, "");
  const breaks = new Uint8Array(text.length + 1);
  let position = 0;
  for (const word of words) {
    breaks[position] = 1;
    position += word.length;
  }
  breaks[position] = 1;
  return { text, breaks };
};

const wordCharacter = /[\p{L}\p{M}\p{N}]/u;
/** Scripts without spaces between words: a word can end at each position. */
const unspacedScript =
  /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}\p{sc=Laoo}\p{sc=Khmr}\p{sc=Mymr}]/u;
const digit = /\p{Nd}/u;
/** `1.000`, `2,5` and `1'000` are one word. */
const numberSeparator = /[.,'\u2019\u066b\u066c]/u;

/** Whether `position` is inside a word, so a text cannot start or end there. */
const insideWord = ({ text, breaks }: Passage, position: number): boolean => {
  if (breaks[position] === 1) {
    return false;
  }
  const at = (offset: number): string => text[position + offset] ?? "";
  if (numberSeparator.test(at(-1))) {
    return digit.test(at(-2)) && digit.test(at(0));
  }
  if (numberSeparator.test(at(0))) {
    return digit.test(at(-1)) && digit.test(at(1));
  }
  const sides = [at(-1), at(0)];
  return (
    Arr.every(sides, (side) => digit.test(side)) ||
    Arr.every(sides, (side) => wordCharacter.test(side) && !unspacedScript.test(side))
  );
};

/** The match texts of one Question. The page must show one text of each list. */
export interface PairTexts {
  readonly question: ReadonlyArray<string>;
  readonly answer: ReadonlyArray<string>;
}

/**
 * The most places that the check reads. A real FAQ has far fewer. A hostile
 * page can have so many that the list takes quadratic time.
 */
const occurrenceLimit = 200_000;

/** The most characters of schema text that the check reads: the search keeps a node for each. */
const schemaLimit = 100_000;

/** Two pairs with the same question share this key. */
const questionKey = (pair: PairTexts): string =>
  Option.getOrElse(
    Arr.findLast(pair.question, (text) => text !== ""),
    () => "",
  );

/** The key of each question text of the schema. */
const questionKeys = (pairs: ReadonlyArray<PairTexts>): ReadonlyMap<string, string> =>
  new Map(
    Arr.flatMap(pairs, (pair) =>
      Arr.map(pair.question, (text) => [text, questionKey(pair)] as const),
    ),
  );

/** The question above a position: the last one that ends at or before it. */
const questionAbove = (
  keys: ReadonlyMap<string, string>,
  occurrences: ReadonlyArray<Occurrence>,
): ((position: number) => string | undefined) => {
  // The occurrences are in the order of their ends, and at one end the longest is the first.
  const questions = Arr.dedupeAdjacentWith(
    Arr.filter(occurrences, (occurrence) => keys.has(occurrence.needle)),
    (left, right) => left.end === right.end,
  );
  return (position) => {
    let low = 0;
    let high = questions.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((questions[middle]?.end ?? 0) <= position) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return keys.get(questions[low - 1]?.needle ?? "");
  };
};

/** The occurrences in the order of the page, without the ones inside another one. */
const outermost = (occurrences: ReadonlyArray<Occurrence>): ReadonlyArray<Occurrence> => {
  const ordered = [...occurrences].sort(
    (left, right) => left.start - right.start || right.end - left.end,
  );
  let end = 0;
  return Arr.filter(ordered, (occurrence) => {
    const outside = occurrence.end > end;
    end = Math.max(end, occurrence.end);
    return outside;
  });
};

/** Some questions of the page and the answers that follow them, up to the next question. */
interface Block {
  readonly questions: Array<string>;
  readonly answers: Array<Occurrence>;
}

const blocksOf = (
  keys: ReadonlyMap<string, string>,
  occurrences: ReadonlyArray<Occurrence>,
): ReadonlyArray<Block> => {
  const blocks: Array<Block> = [];
  let block: Block | undefined;
  for (const occurrence of outermost(occurrences)) {
    const key = keys.get(occurrence.needle);
    if (block === undefined || (key !== undefined && block.answers.length > 0)) {
      block = { questions: [], answers: [] };
      blocks.push(block);
    }
    if (key === undefined) {
      block.answers.push(occurrence);
    } else {
      block.questions.push(key);
    }
  }
  return blocks;
};

/**
 * The blocks with one answer for each question, where the page shows none of
 * the questions at another place. Only then the order of the answers is clear:
 * a question that the page shows two times can have its answer at the other place.
 */
const pairedBlocks = (blocks: ReadonlyArray<Block>): ReadonlySet<Block> => {
  const counts = new Map<string, number>();
  for (const question of Arr.flatMap(blocks, (block) => block.questions)) {
    counts.set(question, (counts.get(question) ?? 0) + 1);
  }
  return new Set(
    Arr.filter(
      blocks,
      ({ questions, answers }) =>
        questions.length === answers.length &&
        Arr.every(questions, (question) => counts.get(question) === 1),
    ),
  );
};

/**
 * The questions to which the page gives each answer text. An answer belongs
 * to the question above it. A page can also show some questions and then
 * their answers, for example in two columns. The answers then belong to the
 * last questions of the block, in the same order. A text after them can hold
 * an answer again, so the order also counts without the repeated answers. A
 * paired block has only its own order.
 */
const pageAnswers = (
  pairs: ReadonlyArray<PairTexts>,
  occurrences: ReadonlyArray<Occurrence>,
): ((answer: string, question: string) => boolean) => {
  const keys = questionKeys(pairs);
  const questionsOf = new Map<string, Set<string>>();
  const add = (answer: string, question: string | undefined): void => {
    if (question !== undefined) {
      questionsOf.set(answer, (questionsOf.get(answer) ?? new Set()).add(question));
    }
  };
  const blocks = blocksOf(keys, occurrences);
  const paired = pairedBlocks(blocks);
  const placed = new Set(Arr.flatMap([...paired], (block) => block.answers));
  const above = questionAbove(keys, occurrences);
  for (const occurrence of occurrences) {
    if (!placed.has(occurrence)) {
      add(occurrence.needle, above(occurrence.start));
    }
  }
  for (const block of blocks) {
    const answers = Arr.map(block.answers, ({ needle }) => needle);
    const lists = paired.has(block) ? [answers] : [answers, [...new Set(answers)]];
    for (const list of lists) {
      const first = Math.max(0, block.questions.length - list.length);
      Arr.forEach(list, (answer, index) => {
        add(answer, block.questions[first + index]);
      });
    }
  }
  return (answer, question) => questionsOf.get(answer)?.has(question) === true;
};

/** The occurrences without the questions inside a heading that the schema leaves out. */
const outsideHeadings = (
  occurrences: ReadonlyArray<Occurrence>,
  pairs: ReadonlyArray<PairTexts>,
  headings: ReadonlySet<string>,
  length: number,
): ReadonlyArray<Occurrence> => {
  if (headings.size === 0) {
    return occurrences;
  }
  // The last end of the headings that start at or before each position.
  const headingEnd = new Uint32Array(length + 1);
  for (const { needle, start, end } of occurrences) {
    if (headings.has(needle)) {
      headingEnd[start] = Math.max(headingEnd[start] ?? 0, end);
    }
  }
  for (let position = 1; position <= length; position += 1) {
    headingEnd[position] = Math.max(headingEnd[position] ?? 0, headingEnd[position - 1] ?? 0);
  }
  const questions = new Set(Arr.flatMap(pairs, (pair) => pair.question));
  const answers = new Set(Arr.flatMap(pairs, (pair) => pair.answer));
  return Arr.filter(occurrences, ({ needle, start, end }) =>
    questions.has(needle) ? (headingEnd[start] ?? 0) < end : answers.has(needle),
  );
};

/**
 * - `in_place`: each text is complete and each answer belongs to its question.
 * - `cut`: a text is on the page only from or up to the middle of a word.
 * - `misplaced`: an answer does not belong to its question.
 */
export type FaqPlacement = "in_place" | "cut" | "misplaced";

/**
 * The placement of schema texts that all occur in the passage. `headings` holds
 * the match texts of the headings that the schema leaves out.
 */
export const faqPlacement = (
  pairs: ReadonlyArray<PairTexts>,
  passage: Passage,
  headings: ReadonlySet<string> = new Set(),
): FaqPlacement => {
  // A text that is longer than the page text, for example with long HTML tags, is not on the page.
  const texts = Arr.filter(
    [
      ...new Set([
        ...Arr.flatMap(pairs, (pair) => [...pair.question, ...pair.answer]),
        ...headings,
      ]),
    ],
    (text) => text.length <= passage.text.length,
  );
  const length = Arr.reduce(texts, 0, (total, text) => total + text.length);
  const occurrences =
    length > schemaLimit ? undefined : substringOccurrences(passage.text, texts, occurrenceLimit);
  if (occurrences === undefined) {
    return "in_place";
  }
  const whole = Arr.filter(
    occurrences,
    ({ start, end }) => !insideWord(passage, start) && !insideWord(passage, end),
  );
  const complete = new Set(Arr.map(whole, ({ needle }) => needle));
  const isComplete = (candidates: ReadonlyArray<string>): boolean =>
    Arr.some(candidates, (text) => complete.has(text));
  if (!Arr.every(pairs, (pair) => isComplete(pair.question) && isComplete(pair.answer))) {
    return "cut";
  }
  const answers = pageAnswers(pairs, outsideHeadings(whole, pairs, headings, passage.text.length));
  return Arr.every(pairs, (pair) =>
    Arr.some(pair.answer, (text) => answers(text, questionKey(pair))),
  )
    ? "in_place"
    : "misplaced";
};
