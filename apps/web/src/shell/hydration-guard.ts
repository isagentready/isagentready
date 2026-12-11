/**
 * A guard for a history traversal before the hydration.
 *
 * The router hydrates the route of the current URL. A Back or Forward before the hydration
 * changes the current URL, but the server HTML stays the HTML of the loaded URL. React then
 * hydrates that HTML with the elements of another page and fails (React error 418). See
 * https://github.com/isagentready/isagentready/issues/184.
 */

/** The browser state that the guard reads and the action that it starts. */
export type HydrationDocument = {
  /** The URL that the browser loaded the document from, after redirects. */
  readonly loadedUrl: string | undefined;
  /** The current URL of the document. */
  readonly currentUrl: string;
  /** Loads the current URL as a new document. */
  readonly reload: () => void;
};

const pathAndQuery = (url: string): string => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};

/**
 * True when the path or the query of the document changed before the hydration. Only a history
 * traversal changes them before the hydration. A change of the fragment alone keeps the page.
 */
export const traversedBeforeHydration = (document: HydrationDocument): boolean =>
  document.loadedUrl !== undefined &&
  pathAndQuery(document.loadedUrl) !== pathAndQuery(document.currentUrl);

/**
 * Loads the current URL again when a traversal changed it before the hydration. The returned
 * promise never settles, so the router does not hydrate the server HTML of the other URL.
 * Without a traversal, the result is `undefined` and the hydration continues.
 */
export const holdHydrationAfterTraversal = (
  document: HydrationDocument,
): Promise<void> | undefined => {
  if (!traversedBeforeHydration(document)) {
    return undefined;
  }
  document.reload();
  return new Promise<void>(() => undefined);
};

/** The document state of the browser. Only the client calls it, during the hydration. */
export const browserDocument = (): HydrationDocument => ({
  loadedUrl: performance.getEntriesByType("navigation")[0]?.name,
  currentUrl: window.location.href,
  reload: () => window.location.reload(),
});
