/**
 * Headers of the page of a page scan. A person who has the id of a page scan can read its report,
 * and the report shows the path of the page, which can hold a token. So no link of the page gives
 * its URL to another site, and no search engine indexes it.
 */
import { decodeSegment } from "../server/scan-markdown.ts";

/** The parts of a URL that decide its private headers. */
export type PagePath = Pick<URL, "pathname" | "searchParams">;

/** The parts of a path, each one decoded. The router decodes the path in the same way. */
const segmentsOf = (pathname: string): ReadonlyArray<string> =>
  pathname
    .split("/")
    .flatMap((segment) => decodeSegment(segment).split("/"))
    .filter((segment) => segment !== "");

/** `/:locale/scan/<domain>/pages/...`, also when a part of the path is percent-encoded. */
const isPageScanPath = (pathname: string): boolean => {
  const [, scan, , kind] = segmentsOf(pathname);
  return scan?.toLowerCase() === "scan" && kind?.toLowerCase() === "pages";
};

const pageScanHeaders: ReadonlyArray<readonly [string, string]> = [
  ["referrer-policy", "no-referrer"],
  ["x-robots-tag", "noindex"],
];

/**
 * The headers of the page of a site scan with `?page=`: the query holds the URL of the page that
 * the visitor entered. The page of the site stays public, so only this URL of it is private.
 */
const enteredPageHeaders: ReadonlyArray<readonly [string, string]> = [
  ["referrer-policy", "same-origin"],
  ["x-robots-tag", "noindex"],
];

/** The private headers of a scan page, or none for a page whose URL holds no path of a visitor. */
export const scanPrivateHeaders = (url: PagePath): ReadonlyArray<readonly [string, string]> => {
  if (isPageScanPath(url.pathname)) {
    return pageScanHeaders;
  }
  return url.searchParams.has("page") && segmentsOf(url.pathname)[1]?.toLowerCase() === "scan"
    ? enteredPageHeaders
    : [];
};
