/**
 * The result that a tool page shows after a submit. Phoenix checked the
 * input and the quota before it reset the result, so a refused submit kept
 * the last result and only showed the form error. A run that started (or a
 * new result) replaces it.
 */
import type { ToolView, ViewFailure } from "./view.ts";

/** The failures that the LiveView gave before it reset the result. */
const refusedBeforeRun: ReadonlySet<ViewFailure["_tag"]> = new Set([
  "InvalidTarget",
  "EmptyInput",
  "InputTooLarge",
  "ToolRateLimited",
]);

const failureOf = (view: ToolView): ViewFailure | null => {
  const { reply } = view;
  if (reply === null || reply._tag === "Completed") {
    return null;
  }
  return reply._tag === "Failed" ? reply.failure : reply;
};

/** The view whose result the page shows after `next`: `next`, the previous one, or none. */
export const resultAfter = (previous: ToolView | null, next: ToolView): ToolView | null => {
  if (next.reply?._tag === "Completed") {
    return next;
  }
  const failure = failureOf(next);
  return failure !== null && refusedBeforeRun.has(failure._tag) ? previous : null;
};
