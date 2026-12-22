/**
 * The problems of a Chromium page in the stack lane: an uncaught error, a 5xx answer, and a request
 * without a complete answer. `loadThroughNode` fails such a request, so the page gets no status.
 */
import type { Page } from "playwright";

/** The list grows while the page runs. Call it before the first `page.goto`. */
export const pageProblems = (page: Pick<Page, "on">): ReadonlyArray<string> => {
  const problems: Array<string> = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  page.on("response", (response) => {
    if (response.status() >= 500) {
      problems.push(`${response.status()} ${response.url()}`);
    }
  });
  page.on("requestfailed", (request) => {
    // Chromium reports a request that the page itself stops as `net::ERR_ABORTED`.
    if (request.failure()?.errorText === "net::ERR_FAILED") {
      problems.push(`failed ${request.url()}`);
    }
  });
  return problems;
};
