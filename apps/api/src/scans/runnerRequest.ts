/** The request of the Worker to the scan runner container. */
import type { ScanRequest } from "@isagentready/scan-runner/protocol";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { ScanKind } from "./kind.ts";

export interface RunScanRequest {
  readonly scanId: string;
  readonly url: string;
  readonly methodologyVersion: string;
  readonly deadlineMs: number;
  readonly kind: ScanKind;
}

/** The root of a page URL: `https://example.com/docs/` gives `https://example.com/`. */
const rootOf = (url: string): string => `${Arr.join(Arr.take(Str.split(url, "/"), 3), "/")}/`;

/**
 * The page URL goes in its own field, and `url` holds the root of the website.
 * A container of a version before page scans ignores the field. It scans the
 * website and never gets the path, which can hold a token.
 */
export const containerRequest = ({
  kind,
  methodologyVersion,
  scanId,
  url,
}: RunScanRequest): ScanRequest => ({
  scanId,
  methodologyVersion,
  ...(kind === "page" ? { url: rootOf(url), pageUrl: url } : { url }),
});
