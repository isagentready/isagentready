/**
 * The sites that the Worker serves. Port of the host rules of
 * `Isagentready.SiteConfig.for_host/1` and `Plugs.SiteResolver`: the base
 * URL of the `Link` header and of the discovery documents follows the host
 * of the request. The web Worker forwards the request with its host.
 */
import * as Str from "effect/String";

export interface Site {
  readonly name: string;
  readonly host: string;
}

const isagentready: Site = { name: "IsAgentReady", host: "isagentready.com" };
const webmcpaudit: Site = { name: "WebMCP Audit", host: "webmcpaudit.com" };

/** `SiteConfig.for_host/1`. Each other host, also an internal one, is IsAgentReady. */
export const siteForHost = (host: string | undefined): Site => {
  const bare = Str.toLowerCase(Str.split(host ?? "", ":")[0] ?? "");
  const withoutWww = Str.startsWith("www.")(bare) ? Str.slice(4)(bare) : bare;
  return withoutWww === "webmcpaudit.com" ? webmcpaudit : isagentready;
};

export const baseUrlOf = (site: Site): string => `https://${site.host}`;
