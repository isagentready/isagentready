/**
 * Headers of the page of a page scan. A person who has the id of a page scan can read its report,
 * and the report shows the path of the page, which can hold a token. So no link of the page gives
 * its URL to another site, and no search engine indexes it.
 */
import { decodeSegment } from "../server/scan-markdown.ts";

/** `/:locale/scan/<domain>/pages/...`, also when a part of the path is percent-encoded. */
export const isPageScanPath = (pathname: string): boolean => {
  const [, scan, , kind] = pathname
    .split("/")
    .flatMap((segment) => decodeSegment(segment).split("/"))
    .filter((segment) => segment !== "");
  return scan?.toLowerCase() === "scan" && kind?.toLowerCase() === "pages";
};

export const pageScanHeaders: ReadonlyArray<readonly [string, string]> = [
  ["referrer-policy", "no-referrer"],
  ["x-robots-tag", "noindex"],
];
