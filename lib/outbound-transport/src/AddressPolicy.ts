/**
 * The address policy of the outbound transport: is an address globally
 * routable? A port of `OutboundTransport.globally_routable?/1`.
 *
 * IPv4 is default-allow with a list of blocked ranges. IPv6 is default-deny:
 * an address must be in the IANA global unicast registry, and the first
 * matching special-purpose entry decides when one matches. The IPv4-mapped
 * form and the NAT64 prefix `64:ff9b::/96` are classified through the
 * embedded IPv4 address.
 */
import * as Arr from "effect/Array";
import type { IpAddress, Ipv6Address } from "./IpAddress.ts";

type Ipv4Range = readonly [network: readonly [number, number, number, number], prefix: number];

/** Not globally routable IPv4 space (RFC 6890 and the IANA registry). */
const blockedIpv4Ranges: ReadonlyArray<Ipv4Range> = [
  [[0, 0, 0, 0], 8],
  [[10, 0, 0, 0], 8],
  [[100, 64, 0, 0], 10],
  [[127, 0, 0, 0], 8],
  [[169, 254, 0, 0], 16],
  [[172, 16, 0, 0], 12],
  [[192, 0, 0, 0], 24],
  [[192, 0, 2, 0], 24],
  [[192, 88, 99, 0], 24],
  [[192, 168, 0, 0], 16],
  [[198, 18, 0, 0], 15],
  [[198, 51, 100, 0], 24],
  [[203, 0, 113, 0], 24],
  [[224, 0, 0, 0], 4],
  [[240, 0, 0, 0], 4],
];

type Ipv6Network = readonly [number, number, number, number, number, number, number, number];

/** The IANA IPv6 global unicast address assignments. */
const assignedGlobalIpv6Ranges: ReadonlyArray<readonly [Ipv6Network, number]> = [
  [[0x2001, 0, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x200, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x400, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x600, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x800, 0, 0, 0, 0, 0, 0], 22],
  [[0x2001, 0xc00, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0xe00, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x1200, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x1400, 0, 0, 0, 0, 0, 0], 22],
  [[0x2001, 0x1800, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x1a00, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x1c00, 0, 0, 0, 0, 0, 0], 22],
  [[0x2001, 0x2000, 0, 0, 0, 0, 0, 0], 19],
  [[0x2001, 0x4000, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x4200, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x4400, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x4600, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x4800, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x4a00, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x4c00, 0, 0, 0, 0, 0, 0], 23],
  [[0x2001, 0x5000, 0, 0, 0, 0, 0, 0], 20],
  [[0x2001, 0x8000, 0, 0, 0, 0, 0, 0], 19],
  [[0x2001, 0xa000, 0, 0, 0, 0, 0, 0], 20],
  [[0x2001, 0xb000, 0, 0, 0, 0, 0, 0], 20],
  [[0x2002, 0, 0, 0, 0, 0, 0, 0], 16],
  [[0x2003, 0, 0, 0, 0, 0, 0, 0], 18],
  [[0x2400, 0, 0, 0, 0, 0, 0, 0], 12],
  [[0x2410, 0, 0, 0, 0, 0, 0, 0], 12],
  [[0x2600, 0, 0, 0, 0, 0, 0, 0], 12],
  [[0x2610, 0, 0, 0, 0, 0, 0, 0], 23],
  [[0x2620, 0, 0, 0, 0, 0, 0, 0], 23],
  [[0x2630, 0, 0, 0, 0, 0, 0, 0], 12],
  [[0x2800, 0, 0, 0, 0, 0, 0, 0], 12],
  [[0x2a00, 0, 0, 0, 0, 0, 0, 0], 12],
  [[0x2a10, 0, 0, 0, 0, 0, 0, 0], 12],
  [[0x2c00, 0, 0, 0, 0, 0, 0, 0], 12],
];

/**
 * The IANA IPv6 special-purpose registry inside the assigned space, in
 * order. The first entry that contains the address decides. `true` means
 * globally reachable.
 */
const ipv6SpecialPurposePolicy: ReadonlyArray<readonly [Ipv6Network, number, boolean]> = [
  [[0x2001, 1, 0, 0, 0, 0, 0, 1], 128, true],
  [[0x2001, 1, 0, 0, 0, 0, 0, 2], 128, true],
  [[0x2001, 1, 0, 0, 0, 0, 0, 3], 128, true],
  [[0x2001, 4, 0x112, 0, 0, 0, 0, 0], 48, true],
  [[0x2001, 2, 0, 0, 0, 0, 0, 0], 48, false],
  [[0x2001, 3, 0, 0, 0, 0, 0, 0], 32, true],
  [[0x2001, 0, 0, 0, 0, 0, 0, 0], 32, false],
  [[0x2001, 0xdb8, 0, 0, 0, 0, 0, 0], 32, false],
  [[0x2001, 0x20, 0, 0, 0, 0, 0, 0], 28, true],
  [[0x2001, 0x30, 0, 0, 0, 0, 0, 0], 28, true],
  [[0x2001, 0, 0, 0, 0, 0, 0, 0], 23, false],
  [[0x2002, 0, 0, 0, 0, 0, 0, 0], 16, false],
];

type Octets = readonly [number, number, number, number];

const ipv4Integer = (parts: Octets): number =>
  ((parts[0] * 256 + parts[1]) * 256 + parts[2]) * 256 + parts[3];

const compiledBlockedIpv4Ranges: ReadonlyArray<readonly [networkPrefix: number, divisor: number]> =
  Arr.map(blockedIpv4Ranges, ([network, prefix]) => {
    const divisor = 2 ** (32 - prefix);
    return [Math.floor(ipv4Integer(network) / divisor), divisor] as const;
  });

const ipv6Integer = (parts: Ipv6Network): bigint => {
  const high = parts[0] * 0x1_0000_0000 + parts[1] * 0x1_0000 + parts[2];
  const mid = parts[3] * 0x1_0000_0000 + parts[4] * 0x1_0000 + parts[5];
  const low = parts[6] * 0x1_0000 + parts[7];
  return (BigInt(high) << 80n) | (BigInt(mid) << 32n) | BigInt(low);
};

const compiledGlobalIpv6Ranges: ReadonlyArray<readonly [networkPrefix: bigint, shift: bigint]> =
  Arr.map(assignedGlobalIpv6Ranges, ([network, prefix]) => {
    const shift = BigInt(128 - prefix);
    return [ipv6Integer(network) >> shift, shift] as const;
  });

const compiledIpv6SpecialPurposePolicy: ReadonlyArray<
  readonly [networkPrefix: bigint, shift: bigint, global: boolean]
> = Arr.map(ipv6SpecialPurposePolicy, ([network, prefix, global]) => {
  const shift = BigInt(128 - prefix);
  return [ipv6Integer(network) >> shift, shift, global] as const;
});

/** The IPv4 address in the last two groups of an IPv6 address. */
const embeddedIpv4 = (high: number, low: number): Octets => [
  Math.floor(high / 256),
  high % 256,
  Math.floor(low / 256),
  low % 256,
];

const ipv4Routable = (address: Octets): boolean => {
  const value = ipv4Integer(address);
  for (const [networkPrefix, divisor] of compiledBlockedIpv4Ranges) {
    if (Math.floor(value / divisor) === networkPrefix) {
      return false;
    }
  }
  return true;
};

/** Whether the first six groups are `::ffff:0:0/96` or NAT64 `64:ff9b::/96`. */
const isEmbeddedIpv4Prefix = (parts: Ipv6Network): boolean =>
  parts[2] === 0 &&
  parts[3] === 0 &&
  parts[4] === 0 &&
  ((parts[0] === 0 && parts[1] === 0 && parts[5] === 0xffff) ||
    (parts[0] === 0x64 && parts[1] === 0xff9b && parts[5] === 0));

const ipv6Routable = (address: Ipv6Address): boolean => {
  const parts = address.parts;
  if (isEmbeddedIpv4Prefix(parts)) {
    return ipv4Routable(embeddedIpv4(parts[6], parts[7]));
  }
  const value = ipv6Integer(parts);
  let assigned = false;
  for (const [networkPrefix, shift] of compiledGlobalIpv6Ranges) {
    if (value >> shift === networkPrefix) {
      assigned = true;
      break;
    }
  }
  if (!assigned) return false;
  for (const [networkPrefix, shift, global] of compiledIpv6SpecialPurposePolicy) {
    if (value >> shift === networkPrefix) {
      return global;
    }
  }
  return true;
};

/** Returns whether one parsed IP address is globally routable under the transport policy. */
export const globallyRoutable = (address: IpAddress): boolean =>
  address.family === "inet" ? ipv4Routable(address.parts) : ipv6Routable(address);
