/**
 * Runs a browser API call that can throw and gives null on a failure. A browser throws on web
 * storage in a private window or when the visitor blocks site data, and `JSON.parse` throws on a
 * damaged stored value. Analytics must never break a page, so the failure becomes a value here.
 */
export const attempt = <A>(action: () => A): A | null => {
  // oxlint-disable-next-line isagentready/no-try-catch -- The one boundary where a browser exception becomes a value.
  try {
    return action();
  } catch {
    return null;
  }
};
