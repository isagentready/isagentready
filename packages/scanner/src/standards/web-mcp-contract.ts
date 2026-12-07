/**
 * Port of `Isagentready.Standards.WebMCPContract`: checks that the WebMCP
 * specification sources still define each signal that the scanner reads.
 * `mix webmcp.verify_spec` downloads the sources and calls `verify/2`.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";

interface Signal {
  readonly label: string;
  readonly alternatives: ReadonlyArray<string>;
  /** `:any`: one alternative is enough. Default: every alternative must be present. */
  readonly any?: true;
}

const imperativeSignals: ReadonlyArray<Signal> = [
  { label: "Document extension", alternatives: ["partial interface Document"] },
  {
    label: "Document.modelContext",
    alternatives: ["readonly attribute ModelContext modelContext"],
  },
  { label: "registerTool", alternatives: ["registerTool(ModelContextTool tool"] },
  { label: "required name", alternatives: ["required DOMString name"] },
  { label: "required description", alternatives: ["required DOMString description"] },
  {
    label: "tool name grammar",
    alternatives: [
      "[=string/length=] must be between 1 and 128",
      "U+005F LOW LINE",
      "U+002D HYPHEN-MINUS",
      "U+002E FULL STOP",
    ],
  },
  { label: "inputSchema", alternatives: ["object inputSchema"] },
  { label: "required execute", alternatives: ["required ToolExecuteCallback execute"] },
  { label: "readOnlyHint", alternatives: ["boolean readOnlyHint"] },
  { label: "untrustedContentHint", alternatives: ["boolean untrustedContentHint"] },
  { label: "exposedTo", alternatives: ["sequence<USVString> exposedTo"] },
  { label: "AbortSignal", alternatives: ["AbortSignal signal"] },
  {
    label: "Permissions-Policy tools",
    alternatives: ["permission>tools", 'identified by the string "tools"'],
    any: true,
  },
];

const declarativeSignals: ReadonlyArray<Signal> = [
  { label: "toolname", alternatives: ["toolname"] },
  { label: "tooldescription", alternatives: ["tooldescription"] },
  { label: "toolautosubmit", alternatives: ["toolautosubmit"] },
  { label: "toolparamdescription", alternatives: ["toolparamdescription"] },
];

const missingSignals = (source: string, signals: ReadonlyArray<Signal>): ReadonlyArray<string> =>
  Arr.flatMap(signals, (signal) => {
    const present = (alternative: string): boolean => Str.includes(alternative)(source);
    const found =
      signal.any === true
        ? Arr.some(signal.alternatives, present)
        : Arr.every(signal.alternatives, present);
    return found ? [] : [signal.label];
  });

/** `verify/2`: the labels of the missing signals. An empty list means `:ok`. */
export const verifyWebMcpContract = (
  imperativeSource: string,
  declarativeSource: string,
): ReadonlyArray<string> => [
  ...missingSignals(imperativeSource, imperativeSignals),
  ...missingSignals(declarativeSource, declarativeSignals),
];
