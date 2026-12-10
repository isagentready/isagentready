/** The languages of the code highlighter. The usage ids of a code block use the same list. */
export const highlightLanguages = [
  "elixir",
  "heex",
  "html",
  "json",
  "javascript",
  "typescript",
  "python",
  "yaml",
  "plain",
] as const;

export type HighlightLanguage = (typeof highlightLanguages)[number];
