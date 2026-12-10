/**
 * Usage events of the design system. A copy button and an install card tab dispatch a DOM event
 * that bubbles to the document. The analytics client of the web app listens for it and sends it
 * only with consent. The components know nothing about analytics or consent.
 */
import { highlightLanguages, type HighlightLanguage } from "./highlight-languages.ts";

/** A copy button copied its text. */
export const snippetCopiedEvent = "iar:snippet-copied";

/** A visitor chose a tool in an install card. */
export const installTabSelectedEvent = "iar:install-tab-selected";

export type InstallRow = "scan" | "fix";

export type SnippetCopiedDetail = {
  readonly snippet: SnippetId;
  readonly row: InstallRow | undefined;
};

export type InstallTabSelectedDetail = {
  readonly tool: InstallTool;
  readonly row: InstallRow;
};

/** The tools of the install cards. A tool name is a tab value and the snippet id of its copy. */
export const installTools = ["claude", "codex", "copilot", "docker"] as const;

export type InstallTool = (typeof installTools)[number];

/** The steps of the discoverability probe on the developers page. */
const probeSteps = [1, 2, 3, 4, 5] as const;

type CodeSnippet = `code-${HighlightLanguage}`;
type ProbeStepSnippet = `probe-step-${(typeof probeSteps)[number]}`;

/**
 * Each snippet id that a copy can send. An id is a fixed name, never free text. The client drops
 * each other value, so a script on the page cannot send a host name or a domain as an id.
 */
export const snippetIds: ReadonlyArray<SnippetId> = [
  ...installTools,
  ...highlightLanguages.map((language): CodeSnippet => `code-${language}`),
  ...probeSteps.map((step): ProbeStepSnippet => `probe-step-${step}`),
  "blog-link",
  "ci-workflow",
  "cli-install",
  "cli-scan",
  "command",
  "llms-existing",
  "llms-generated",
  "report-prompt",
  "sdk-example",
  "sdk-install",
  "share-link",
];

export type SnippetId =
  | InstallTool
  | CodeSnippet
  | ProbeStepSnippet
  | "blog-link"
  | "ci-workflow"
  | "cli-install"
  | "cli-scan"
  | "command"
  | "llms-existing"
  | "llms-generated"
  | "report-prompt"
  | "sdk-example"
  | "sdk-install"
  | "share-link";

const member = <T extends string>(list: ReadonlyArray<T>, value: unknown): T | undefined =>
  list.find((item) => item === value);

/** A known snippet id, or undefined for each other value. */
export const snippetId = (value: unknown): SnippetId | undefined => member(snippetIds, value);

/** A known install tool, or undefined for each other value. */
export const installTool = (value: unknown): InstallTool | undefined => member(installTools, value);

/** The snippet id of probe step `index` (from 0), or undefined after the last known step. */
export const probeStepSnippet = (index: number): SnippetId | undefined =>
  snippetId(`probe-step-${index + 1}`);

export const installRow = (value: unknown): InstallRow | undefined =>
  value === "scan" || value === "fix" ? value : undefined;

type Dataset = Readonly<Record<string, string | undefined>>;

type RowSource = {
  readonly closest: (selector: string) => { readonly dataset: Dataset } | null;
};

/** The install row of an element: the `data-install-row` of the element or an ancestor. */
const rowOf = (element: RowSource): InstallRow | undefined =>
  installRow(element.closest("[data-install-row]")?.dataset["installRow"]);

/** The detail of a copy, or null when the button has no known `data-copy-snippet`. */
export const snippetCopiedDetail = (
  button: RowSource & { readonly dataset: Dataset },
): SnippetCopiedDetail | null => {
  const snippet = snippetId(button.dataset["copySnippet"]);
  return snippet === undefined ? null : { snippet, row: rowOf(button) };
};

/** Dispatches the copy event of a fixed snippet id from `target`. The event bubbles. */
export const dispatchSnippetCopied = (target: EventTarget, detail: SnippetCopiedDetail): void => {
  target.dispatchEvent(new CustomEvent(snippetCopiedEvent, { bubbles: true, detail }));
};

/** The detail of a tab choice, or null outside an install row or for an unknown tool. */
export const installTabSelectedDetail = (
  group: RowSource,
  tool: string,
): InstallTabSelectedDetail | null => {
  const valid = installTool(tool);
  const row = rowOf(group);
  return valid === undefined || row === undefined ? null : { tool: valid, row };
};
