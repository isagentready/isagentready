/**
 * Port of `Isagentready.Scanning.Checkers.HeaderSegments`: splits a header
 * value at a delimiter outside quoted strings and `<...>` URIs.
 */
import { trim } from "./elixir.ts";

interface SplitState {
  readonly segments: Array<string>;
  current: string;
  quoted: boolean;
  escaped: boolean;
  angle: boolean;
}

const flush = (state: SplitState): void => {
  const segment = trim(state.current);
  if (segment !== "") {
    state.segments.push(segment);
  }
  state.current = "";
};

/** The quote and escape flags after a character inside or at the edge of a quoted string. */
const quoteStep = (state: SplitState, character: string): boolean => {
  if (state.escaped) {
    state.escaped = false;
    return true;
  }
  if (state.quoted && character === "\\") {
    state.escaped = true;
    return true;
  }
  if (!state.angle && character === '"') {
    state.quoted = !state.quoted;
    return true;
  }
  return false;
};

/** The angle flag after a character outside a quoted string. */
const angleStep = (state: SplitState, character: string): void => {
  if (!state.quoted && character === "<") {
    state.angle = true;
  } else if (state.angle && character === ">") {
    state.angle = false;
  }
};

/** Updates the quote, escape and angle flags for a character that the segment keeps. */
const keep = (state: SplitState, character: string): void => {
  state.current += character;
  if (!quoteStep(state, character)) {
    angleStep(state, character);
  }
};

/**
 * `HeaderSegments.split/2`. Each segment is trimmed and empty segments are
 * dropped. An unterminated quoted string, escape or angle URI gives `[]`.
 */
export const splitHeaderSegments = (value: string, delimiter: string): ReadonlyArray<string> => {
  const state: SplitState = {
    segments: [],
    current: "",
    quoted: false,
    escaped: false,
    angle: false,
  };
  for (const character of value) {
    const splits = !state.escaped && !state.quoted && !state.angle && character === delimiter;
    if (splits) {
      flush(state);
    } else {
      keep(state, character);
    }
  }
  if (state.quoted || state.escaped || state.angle) {
    return [];
  }
  flush(state);
  return state.segments;
};
