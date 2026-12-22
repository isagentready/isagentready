/**
 * What the scorecard shows. It is derived from the tool result alone, without
 * the DOM and without the bridge.
 */
import type { ToolResult } from "../bridge.ts";
import type { Fields } from "../values.ts";

export type Card =
  | { readonly kind: "waiting" }
  | { readonly kind: "report"; readonly domain: string; readonly report: Fields }
  | { readonly kind: "state"; readonly domain: string; readonly result: Fields }
  | { readonly kind: "error"; readonly text: string }
  | { readonly kind: "canceled" }
  | { readonly kind: "unsupported" };

const REPORT_VERSIONS: ReadonlyArray<unknown> = ["1", "2", "3", "4"];
const STATES: ReadonlyArray<unknown> = ["started", "pending", "running", "not_found"];

/** The card of a tool result: a report, a scan state, a tool error or an unknown shape. */
export const cardOf = (result: ToolResult): Card => {
  if (result.isError) {
    return { kind: "error", text: result.text };
  }
  const content = result.structuredContent;
  const domain = content?.["domain"];
  if (content === null || typeof domain !== "string") {
    return { kind: "unsupported" };
  }
  if (REPORT_VERSIONS.includes(content["schema_version"])) {
    return { kind: "report", domain, report: content };
  }
  return STATES.includes(content["state"])
    ? { kind: "state", domain, result: content }
    : { kind: "unsupported" };
};
