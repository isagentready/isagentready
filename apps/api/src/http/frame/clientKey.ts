/**
 * The key of a client for the request limits. `cf-connecting-ip` holds the
 * address that Cloudflare saw. A provider usually gives one host a whole
 * IPv6 /64, so an IPv6 address counts by its /64 prefix. An IPv4 address and
 * an IPv4-mapped IPv6 address count whole. A value that is not an address
 * stays as it is.
 */
import * as Arr from "effect/Array";
import { parseAddress } from "@isagentready/outbound-transport/ip-address";

const hex = (group: number): string => group.toString(16);

const dotted = (high: number, low: number): string =>
  `${Math.floor(high / 256)}.${high % 256}.${Math.floor(low / 256)}.${low % 256}`;

/** The limit key of the value of `cf-connecting-ip`. */
export const clientKey = (header: string | undefined): string => {
  if (header === undefined) {
    return "unknown";
  }
  const address = parseAddress(header);
  if (address === undefined || address.family === "inet") {
    return header;
  }
  const [a, b, c, d, e, f, g, h] = address.parts;
  const mapped = a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff;
  return mapped ? dotted(g, h) : `${Arr.join(Arr.map([a, b, c, d], hex), ":")}::/64`;
};
