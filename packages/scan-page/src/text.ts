/** The bounds of the scan page for text from a scanned site. */
import { boundedText } from "@isagentready/report/site-text";
import * as Str from "effect/String";

export { boundedText, limits, visibleText } from "@isagentready/report/site-text";

/** `boundedText` for an optional value. An empty value becomes `null`. */
export const boundedOptional = (value: unknown, max: number): string | null =>
  typeof value === "string" && Str.trim(value) !== "" ? boundedText(value, max) : null;
