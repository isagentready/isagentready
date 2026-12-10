/**
 * Port of `Isagentready.Tools.Target`: the domain or URL that a visitor
 * enters in a free tool.
 *
 * Every tool checks the input with the scan URL format rules
 * (`Scanning.validate_scan_url_format/1`), so the tools accept the same input
 * as the scan form. The check does no DNS lookup: the pinned transport of the
 * `Fetcher` refuses a private address at request time.
 */
import { globallyRoutable } from "@isagentready/outbound-transport/address-policy";
import { parseAddress } from "@isagentready/outbound-transport/ip-address";
import { byteSize, downcase, trim } from "@isagentready/scanner/elixir";
import { extractBaseUrl, extractDomain, robotMatchTarget } from "@isagentready/scanner/helpers";
import { parseUri, type Uri, uriToString } from "@isagentready/scanner/uri";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { InvalidTarget } from "./Errors.ts";
import { maxFieldUnits } from "./internal/Input.ts";

/** A parsed tool target. */
export interface Target {
  /** The origin and the path of the input, or `/`. */
  readonly url: string;
  /** Scheme, host and a non-default port, in lower case. */
  readonly origin: string;
  /** The host as entered, in lower case. robots.txt names this host. */
  readonly host: string;
  /** The host without one leading `www.` (`Helpers.extract_domain/1`). The llms.txt draft names the site with it. */
  readonly domain: string;
  /** The path and query of the input, or `null` for the site root. */
  readonly path: string | null;
}

const maxUrlBytes = 2048;
const httpScheme = /^https?:\/\//i;
const anyScheme = /^[a-z][a-z0-9+\-.]*:\/\//i;

const withScheme = (input: string): string => (httpScheme.test(input) ? input : `https://${input}`);

const cleanHost = (host: string): string => Str.replace(Str.replace(host, /^\[+/, ""), /\]+$/, "");

/**
 * `private_ip?/1`: an IP literal outside the public ranges. Elixir asked the
 * strict `URI.new/1` parser and the credential and port checks first, so a
 * private literal with credentials, a bad port or a space in the path passed
 * the format check. Elixir also checked only hosts of digits, dots and
 * colons, so `[fe80::1]` passed. The port refuses every private literal.
 */
const privateLiteral = (uri: Uri): boolean => {
  const address = parseAddress(cleanHost(uri.host ?? ""));
  return address !== undefined && !globallyRoutable(address);
};

/** `Scanning.validate_scan_url_format/1` without its message. A field over 64 KiB fails. */
export const isScanUrlFormat = (input: string): boolean => {
  if (input.length > maxFieldUnits) {
    return false;
  }
  const url = trim(input);
  if (url === "" || byteSize(url) > maxUrlBytes) {
    return false;
  }
  if (anyScheme.test(url) && !httpScheme.test(url)) {
    return false;
  }
  const uri = parseUri(withScheme(url));
  const host = uri.host;
  if (host === undefined || host === "" || host === "localhost") {
    return false;
  }
  return !privateLiteral(uri);
};

/** `input_path/1`. The parser gives no empty path: `URI.parse/1` turns it into `nil`. */
const inputPath = (uri: Uri, text: string): string | null =>
  (uri.path === undefined || uri.path === "/") && uri.query === undefined
    ? null
    : robotMatchTarget(text);

/**
 * `Target.parse/1`: the full URL with a scheme, the origin, the host as
 * entered, a display domain without `www.` and the optional path and query.
 */
export const parseTarget = (input: unknown): Effect.Effect<Target, InvalidTarget> => {
  if (typeof input !== "string" || input.length > maxFieldUnits) {
    return Effect.fail(new InvalidTarget());
  }
  const trimmed = trim(input);
  if (!isScanUrlFormat(trimmed)) {
    return Effect.fail(new InvalidTarget());
  }
  const uri = parseUri(withScheme(trimmed));
  const text = uriToString(uri);
  if (uri.host === undefined || text === undefined) {
    return Effect.fail(new InvalidTarget());
  }
  const origin = downcase(extractBaseUrl(text));
  const path = inputPath(uri, text);
  return Effect.succeed({
    url: origin + (path ?? "/"),
    origin,
    host: downcase(uri.host),
    domain: extractDomain(origin),
    path,
  });
};
