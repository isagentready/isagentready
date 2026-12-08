/**
 * Usage events of the design system. A copy button and an install card tab dispatch a DOM event
 * that bubbles to the document. The analytics client of the web app listens for it and sends it
 * only with consent. The components know nothing about analytics or consent.
 */

/** A copy button copied its text. */
export const snippetCopiedEvent = "iar:snippet-copied";

/** A visitor chose a tool in an install card. */
export const installTabSelectedEvent = "iar:install-tab-selected";

export type InstallRow = "scan" | "fix";

export type SnippetCopiedDetail = {
  readonly snippet: string;
  readonly row: InstallRow | undefined;
};

export type InstallTabSelectedDetail = {
  readonly tool: string;
  readonly row: InstallRow;
};

/**
 * A snippet id or a tool name: a short lowercase slug, never free text. A dot is not allowed, so
 * a host name or an IPv4 address never passes.
 */
const slug = /^[a-z0-9][a-z0-9_-]{0,47}$/;

export const usageSlug = (value: unknown): string | undefined =>
  typeof value === "string" && slug.test(value) ? value : undefined;

export const installRow = (value: unknown): InstallRow | undefined =>
  value === "scan" || value === "fix" ? value : undefined;

type Dataset = Readonly<Record<string, string | undefined>>;

type RowSource = {
  readonly closest: (selector: string) => { readonly dataset: Dataset } | null;
};

/** The install row of an element: the `data-install-row` of the element or an ancestor. */
const rowOf = (element: RowSource): InstallRow | undefined =>
  installRow(element.closest("[data-install-row]")?.dataset["installRow"]);

/** The detail of a copy, or null when the button has no valid `data-copy-snippet`. */
export const snippetCopiedDetail = (
  button: RowSource & { readonly dataset: Dataset },
): SnippetCopiedDetail | null => {
  const snippet = usageSlug(button.dataset["copySnippet"]);
  return snippet === undefined ? null : { snippet, row: rowOf(button) };
};

/** Dispatches the copy event of a fixed snippet id from `target`. The event bubbles. */
export const dispatchSnippetCopied = (target: EventTarget, detail: SnippetCopiedDetail): void => {
  target.dispatchEvent(new CustomEvent(snippetCopiedEvent, { bubbles: true, detail }));
};

/** The detail of a tab choice, or null outside an install row or for an invalid tool. */
export const installTabSelectedDetail = (
  group: RowSource,
  tool: string,
): InstallTabSelectedDetail | null => {
  const valid = usageSlug(tool);
  const row = rowOf(group);
  return valid === undefined || row === undefined ? null : { tool: valid, row };
};
