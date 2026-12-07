/**
 * The Markdown of a scan report for a client that prefers `text/markdown`. A port of the scan part
 * of `PublicReportNegotiation`: the latest completed scan of a domain, or one stored scan. Another
 * state gives `null`, and the client gets the HTML page, as in Phoenix.
 */
import { parseScanPath } from "../pages/scan/route-data.ts";
import { createApiClient, type ScanExport } from "./api-client.ts";

type ApiFetch = (request: Request) => Promise<Response>;

/** The path of a scan report: `/<locale>/scan/<domain>[/snapshots/<id>]`. */
const scanRoute = (
  pathname: string,
): { readonly locale: string; readonly splat: string } | null => {
  const match = /^\/(en|nl)\/scan\/(.+)$/.exec(pathname);
  return match === null ? null : { locale: match[1] ?? "en", splat: match[2] ?? "" };
};

export const scanReportMarkdown = async (
  pathname: string,
  request: Request,
  site: string,
  api: ApiFetch,
): Promise<ScanExport | null> => {
  const route = scanRoute(pathname);
  if (route === null) {
    return null;
  }
  const path = parseScanPath(route.splat.split("/").map(decodeSegment).join("/"));
  if (path.kind === "invalid") {
    return null;
  }
  const result = await createApiClient({ fetch: api }).scanExport(
    {
      domain: path.domain,
      scanId: path.kind === "snapshot" ? path.scanId : null,
      compareTo: null,
      locale: route.locale,
      site,
    },
    "markdown",
    { ip: request.headers.get("cf-connecting-ip") },
  );
  return result.ok ? result.data : null;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Decodes the percent escapes of one path segment, as the router does for the page. A broken
 * escape keeps its text, and a byte sequence that is not UTF-8 becomes U+FFFD, so no input
 * throws.
 */
export const decodeSegment = (segment: string): string => {
  const bytes: Array<number> = [];
  for (let index = 0; index < segment.length; index += 1) {
    const escape = /^%[0-9A-Fa-f]{2}/.exec(segment.slice(index));
    if (escape === null) {
      const character = String.fromCodePoint(segment.codePointAt(index) ?? 0xfffd);
      bytes.push(...encoder.encode(character));
      index += character.length - 1;
    } else {
      bytes.push(Number.parseInt(escape[0].slice(1), 16));
      index += 2;
    }
  }
  return decoder.decode(Uint8Array.from(bytes));
};
