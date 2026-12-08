/**
 * Finds the work that a pull request description defers. A deferral is one of
 * these:
 *
 * - a paragraph or list item under a heading that names work this change does
 *   not do, such as "Not in this change", "Follow-ups", "Out of scope",
 *   "Future work" or "Known limit outside this change";
 * - a paragraph or list item that says the work is "a separate change", "left
 *   for a follow-up" or "out of scope".
 *
 * Each deferral must link an issue (`#123`, `owner/repo#123` or an issue URL).
 * A "Possible follow-ups" section holds ideas with no known need: its items
 * need no issue. A deferral heading inside or around that section still needs
 * an issue for each item. HTML comments and fenced code blocks do not count.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const DEFERRAL_HEADING =
  /^#{1,6}\s*(?:not in this (?:change|pr)\b|(?:what (?:is|was) )?not (?:yet )?(?:covered|in scope|handled|addressed|done|fixed|included|implemented)\b|follow-?ups?\b(?! after review)(?!.*\bin this (?:change|pr)\b)|out of scope\b|deferred\b|(?:remaining|future) work\b|left out\b)/iu;
/** A heading that puts its subject outside this change, for example "Follow-up (not in this PR)". */
const OUTSIDE_CHANGE_HEADING = /^#{1,6}\s.*\b(?:not in|outside(?: of)?) this (?:change|pr)\b/iu;
const ANY_HEADING = /^#{1,6}\s/u;
const HEADING_LEVEL = /^#+/u;
const BOLD_HEADING = /^(?:\*\*(.+?)\*\*|__(.+?)__):?$/u;
const DEFERRAL_PHRASE =
  /\b(?:(?:a|its own) (?:separate|later|future) (?:change|pr)\b|separate change\b|left for a follow-?up\b|(?:is|as|for) a (?:possible |reasonable )?follow-?up\b(?! (?:to|of|from|for|after)\b)|(?:is|are|remains?) deferred (?:to|until|for)\b|out of scope\b)/iu;
const POSSIBLE_HEADING = /^#{1,6}\s*possible follow-?ups?\b/iu;
const ISSUE_REFERENCE =
  /(?:^|[\s(])(?:(?<repo>[\w.-]+\/[\w.-]+))?#(?<number>\d+)\b|https:\/\/github\.com\/(?<urlRepo>[\w.-]+\/[\w.-]+)\/issues\/(?<urlNumber>\d+)\b/gu;
const TABLE_ROW = /^\|/u;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]/u;
const COMMENT_START = "<!--";
const COMMENT_END = "-->";
const FENCED_BLOCK = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gmu;
const UNCLOSED_COMMENT = /^ {0,3}<!--/mu;

type SectionKind = "deferral" | "possible";
type LineKind = "blank" | "heading" | "start" | "continue";

interface Section {
  readonly kind: SectionKind;
  readonly level: number;
}

interface Block {
  readonly text: string;
  readonly heading: boolean;
}

interface SplitState {
  readonly blocks: ReadonlyArray<Block>;
  readonly open: boolean;
}

interface ClassifyState {
  readonly blocks: ReadonlyArray<ClassifiedBlock>;
  readonly sections: ReadonlyArray<Section>;
}

const EMPTY_SPLIT: SplitState = { blocks: [], open: false };

interface ClassifiedBlock {
  readonly text: string;
  readonly kind: SectionKind | null;
}

/** One issue reference. `repository` is `null` for a reference to the same repository. */
export interface IssueReference {
  readonly repository: string | null;
  readonly number: number;
}

const EMPTY_CLASSIFY: ClassifyState = { blocks: [], sections: [] };

const COMMENT_PREFIX = /<(?:!-?)?$/u;

/**
 * Removes each closed HTML comment. After each cut, the scan reads the cut again
 * with the start of a marker before it, so a removal cannot join a new start marker.
 * The scan stops at a start marker without an end marker.
 */
const stripClosedComments = (body: string): string => {
  let kept = "";
  let rest = body;
  for (;;) {
    const start = Str.indexOf(COMMENT_START)(rest);
    const inside = Option.isSome(start) ? Str.slice(start.value + COMMENT_START.length)(rest) : "";
    const end = Option.isSome(start) ? Str.indexOf(COMMENT_END)(inside) : Option.none();
    if (Option.isNone(start) || Option.isNone(end)) {
      return `${kept}${rest}`;
    }
    const before = `${kept}${Str.slice(0, start.value)(rest)}`;
    const prefix = COMMENT_PREFIX.exec(before)?.[0] ?? "";
    kept = Str.slice(0, before.length - prefix.length)(before);
    rest = `${prefix}${Str.slice(end.value + COMMENT_END.length)(inside)}`;
  }
};

/** An unclosed comment at the start of a line runs to the end of the body, as in CommonMark. */
const stripUnclosedComment = (body: string): string => {
  const unclosed = UNCLOSED_COMMENT.exec(body);
  return unclosed === null ? body : Str.slice(0, unclosed.index)(body);
};

const stripNonProse = (body: string): string =>
  stripUnclosedComment(Str.replace(FENCED_BLOCK, "")(stripClosedComments(body)));

/** Converts a line that is bold text only (`**Follow-ups**`) to a heading. */
const normalizeHeading = (line: string): string => {
  const bold = BOLD_HEADING.exec(Str.trim(line));
  return bold === null ? line : `## ${bold[1] ?? bold[2] ?? ""}`;
};

const lineKind = (line: string, headingLine: string, open: boolean): LineKind => {
  if (Str.trim(line) === "") {
    return "blank";
  }
  if (ANY_HEADING.test(headingLine)) {
    return "heading";
  }
  return LIST_ITEM.test(line) || !open ? "start" : "continue";
};

/** Splits markdown into blocks: headings, list items with their wrapped lines, and paragraphs. */
const splitBlocks = (body: string): ReadonlyArray<Block> =>
  Arr.reduce(Str.split(/\r?\n/u)(body), EMPTY_SPLIT, (state: SplitState, line): SplitState => {
    const headingLine = normalizeHeading(line);
    const kind = lineKind(line, headingLine, state.open);
    const open = kind === "start" || kind === "continue";
    if (kind === "blank") {
      return { blocks: state.blocks, open };
    }
    if (kind === "continue") {
      const last = Arr.last(state.blocks);
      const merged =
        last._tag === "Some"
          ? Arr.append(Arr.dropRight(state.blocks, 1), {
              text: `${last.value.text} ${Str.trim(line)}`,
              heading: last.value.heading,
            })
          : state.blocks;
      return { blocks: merged, open };
    }
    const block =
      kind === "heading"
        ? { text: Str.trim(headingLine), heading: true }
        : { text: Str.trim(line), heading: false };
    return { blocks: Arr.append(state.blocks, block), open };
  }).blocks;

const sectionKind = (heading: string): SectionKind | null => {
  if (DEFERRAL_HEADING.test(heading) || OUTSIDE_CHANGE_HEADING.test(heading)) {
    return "deferral";
  }
  return POSSIBLE_HEADING.test(heading) ? "possible" : null;
};

/** The open sections after `heading`. A section ends at a heading of the same or a higher level. */
const nextSections = (
  heading: string,
  sections: ReadonlyArray<Section>,
): ReadonlyArray<Section> => {
  const level = (HEADING_LEVEL.exec(heading)?.[0] ?? "#").length;
  const open = Arr.filter(sections, (section) => section.level < level);
  const kind = sectionKind(heading);
  return kind === null ? open : Arr.append(open, { kind, level });
};

/** A deferral section wins over an enclosing or nested "Possible follow-ups" section. */
const effectiveKind = (sections: ReadonlyArray<Section>): SectionKind | null => {
  if (Arr.some(sections, (section) => section.kind === "deferral")) {
    return "deferral";
  }
  const last = Arr.last(sections);
  return last._tag === "Some" ? last.value.kind : null;
};

const classifyBlocks = (body: string): ReadonlyArray<ClassifiedBlock> =>
  Arr.reduce(
    splitBlocks(stripNonProse(body)),
    EMPTY_CLASSIFY,
    (state: ClassifyState, block): ClassifyState => {
      if (block.heading) {
        return { blocks: state.blocks, sections: nextSections(block.text, state.sections) };
      }
      if (TABLE_ROW.test(block.text)) {
        return state;
      }
      return {
        blocks: Arr.append(state.blocks, { text: block.text, kind: effectiveKind(state.sections) }),
        sections: state.sections,
      };
    },
  ).blocks;

const isDeferral = (block: ClassifiedBlock): boolean =>
  block.kind === "deferral" || (block.kind === null && DEFERRAL_PHRASE.test(block.text));

/** The text of each block of `body` that defers work. */
export const findDeferrals = (body: string): ReadonlyArray<string> =>
  Arr.map(Arr.filter(classifyBlocks(body), isDeferral), (block) => block.text);

/** The items of every "Possible follow-ups" section of `body`. */
export const findPossibleFollowUps = (body: string): ReadonlyArray<string> =>
  Arr.map(
    Arr.filter(classifyBlocks(body), (block) => block.kind === "possible"),
    (block) => block.text,
  );

/** The issue references in one deferral. */
export const issueReferences = (text: string): ReadonlyArray<IssueReference> =>
  Arr.map(Array.from(Str.matchAll(text, ISSUE_REFERENCE)), (match) => ({
    repository: match.groups?.["urlRepo"] ?? match.groups?.["repo"] ?? null,
    number: Number(match.groups?.["urlNumber"] ?? match.groups?.["number"] ?? "0"),
  }));

/** Whether `reference` names another repository than `repository` (`owner/name`). */
export const isOtherRepository = (reference: IssueReference, repository: string): boolean =>
  reference.repository !== null &&
  Str.toLowerCase(reference.repository) !== Str.toLowerCase(repository);

/** The message of a failed check. */
export const formatFailure = (untracked: ReadonlyArray<string>): string =>
  Arr.join(
    [
      "The pull request description defers work without a tracking issue.",
      "Each item below is needed work or an idea:",
      "- Needed work (a defect, or a part of the task that is not done): open an issue and link it.",
      "- An improvement idea with no known need: move it under a 'Possible follow-ups' heading.",
      "- No work at all: describe it without a deferral heading or phrase.",
      "Then edit the pull request description. The edit starts a new run of this check.",
      "",
      ...Arr.map(
        untracked,
        (text) => `- ${text.length > 200 ? `${Str.slice(0, 197)(text)}...` : text}`,
      ),
    ],
    "\n",
  );
