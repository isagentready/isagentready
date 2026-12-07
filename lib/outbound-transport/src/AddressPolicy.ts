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
import * as Option from "effect/Option";
import { hasPrefix, type IpAddress, type Ipv6Address } from "./IpAddress.ts";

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

const ipv4InRange = (address: Octets, [network, prefix]: Ipv4Range): boolean => {
  const size = 2 ** (32 - prefix);
  return Math.floor(ipv4Integer(address) / size) === Math.floor(ipv4Integer(network) / size);
};

const ipv6Integer = (parts: Ipv6Network): bigint =>
  Arr.reduce(parts, 0n, (total, part) => (total << 16n) + BigInt(part));

const ipv6InRange = (address: bigint, network: Ipv6Network, prefix: number): boolean => {
  const shift = BigInt(128 - prefix);
  return address >> shift === ipv6Integer(network) >> shift;
};

/** The IPv4 address in the last two groups of an IPv6 address. */
const embeddedIpv4 = (high: number, low: number): Octets => [
  Math.floor(high / 256),
  high % 256,
  Math.floor(low / 256),
  low % 256,
];

const ipv4Routable = (address: Octets): boolean =>
  Arr.every(blockedIpv4Ranges, (range) => !ipv4InRange(address, range));

/** The forms that embed an IPv4 address in the last two groups. */
const embeddingPrefixes: ReadonlyArray<ReadonlyArray<number>> = [
  [0, 0, 0, 0, 0, 0xffff],
  [0x64, 0xff9b, 0, 0, 0, 0],
];

const ipv6Routable = (address: Ipv6Address): boolean => {
  const parts = address.parts;
  if (Arr.some(embeddingPrefixes, (prefix) => hasPrefix(parts, prefix))) {
    return ipv4Routable(embeddedIpv4(parts[6], parts[7]));
  }
  const value = ipv6Integer(parts);
  const assigned = Arr.some(assignedGlobalIpv6Ranges, ([network, prefix]) =>
    ipv6InRange(value, network, prefix),
  );
  if (!assigned) return false;
  return Option.match(
    Arr.findFirst(ipv6SpecialPurposePolicy, ([network, prefix]) =>
      ipv6InRange(value, network, prefix),
    ),
    { onNone: () => true, onSome: ([, , global]) => global },
  );
};

/** Returns whether one parsed IP address is globally routable under the transport policy. */
export const globallyRoutable = (address: IpAddress): boolean =>
  address.family === "inet" ? ipv4Routable(address.parts) : ipv6Routable(address);
