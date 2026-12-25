# Fetcher Specification

> **Historical note:** This document describes the superseded Elixir fetcher and outbound transport. For the current `2027-01` TypeScript scanner and transport, see [docs/architecture/methodology-2027-01.md](../architecture/methodology-2027-01.md) and [docs/development/outbound-transport.md](../development/outbound-transport.md).

The scanner and favicon proxy share one outbound HTTP security boundary. The
boundary accepts attacker-controlled URLs, so validation and connection setup
must remain inseparable.

## Modules

- `Isagentready.OutboundTransport` owns URL validation, DNS resolution, address
  policy, connection pinning, redirects, retries, and response byte limits.
- `Isagentready.Scanning.Fetcher` preserves the normalized scanner response
  shapes for pages, JSON, text, Markdown, and HEAD requests.
- `Isagentready.FaviconCache` applies the smaller favicon policy and validates
  media type plus body magic before caching.

## Destination policy

Only HTTP and HTTPS URLs without credentials are accepted. Hosts and ports must
be valid. IP literals and every A and AAAA answer for a hostname are checked.
The request is rejected when any answer is loopback, private, link-local,
unspecified, multicast, reserved, carrier-grade NAT, benchmarking, or
documentation-only space.

IPv6 is default-deny. The positive policy follows IANA's allocated global
unicast registry and its globally reachable special-purpose exceptions. Space
reserved by IANA or the IETF, unallocated space, obsolete IPv4 translation
forms, and special-purpose entries that are not globally reachable are denied.
The globally reachable NAT64 prefix is classified through its embedded IPv4
address, so it cannot translate a private or otherwise blocked IPv4 target.

The complete answer set is resolved once for each request hop. A and AAAA are
queried independently. An authoritative response with no records is valid
NODATA. A timeout, SERVFAIL, NXDOMAIN, or malformed response in one family does
not reject the hop when the other family returns addresses. The hop fails only
when no family returns an address. Every returned address must pass the policy
above, and the socket is pinned to one of them, so the family that did not
answer is never used. Mint connects to one validated
address directly. The original hostname remains the HTTP Host value and the
HTTPS hostname used for SNI and certificate verification. IPv6 literals are
bracketed only in Host, with a non-default port appended outside the brackets.
This removes the second uncontrolled DNS lookup that enabled DNS rebinding.

Development does not bypass this policy. Tests may inject a process-local
resolver and explicitly trust a local fixture address. Neither option changes
global resolver state.

## Redirect policy

Redirects are handled by the application instead of Req:

1. Resolve relative `Location` values against the current URL.
2. Detect loops and enforce the configured hop count.
3. Resolve and validate the complete destination answer set.
4. Reject HTTPS to HTTP downgrade unless the caller explicitly allows it.
5. Connect to the newly validated pinned address.

Scanner requests allow five redirects by default. Favicon requests allow three.
HTTPS downgrade is disabled by default. A malformed or non-UTF-8 `Location`
value is returned as `:invalid_redirect` instead of escaping as an exception.

## Response limits

Mint reads responses in passive streaming mode. A response with a declared
`Content-Length` above the budget is rejected immediately for body-bearing
requests. Chunked and undeclared bodies are accumulated only while the running
size remains within the budget. The connection is closed as soon as the budget
is crossed. HEAD and bodyless 1xx, 204, and 304 responses ignore declared body
lengths and discard any received body bytes. Interim response metadata is not
merged into the final response.

Scanner responses allow 2 MB. Favicons allow 100 KB. Compression is disabled
with `Accept-Encoding: identity`, so an untrusted compressed body is never
expanded outside the same byte budget. Oversized responses return
`{:error, {:body_too_large, limit}}`; they are not truncated and treated as
valid content.

## Retry and timeout policy

Scanner defaults:

- connect timeout: 5 seconds
- receive timeout: 10 seconds
- total deadline for one request, including DNS, redirects, retries and the
  body: 20 seconds (the receive timeout resets on each chunk, so this cap stops
  a server that sends a slow trickle of bytes)
- transient retries: one
- response limit: 2 MB
- redirects: five

Favicon defaults:

- connect timeout: 5 seconds
- receive timeout: 5 seconds
- retries: none
- response limit: 100 KB
- redirects: three

Validation failures are never retried. DNS, timeout, and connection-refused
errors retain the structured `Req.TransportError` form used by scan job error
classification.

## Favicon validation

A favicon response succeeds only when it has status 200, a non-empty body, and
an explicit allowlisted raster media type. Supported raster formats are PNG,
JPEG, GIF, WebP, AVIF, BMP, and ICO. SVG, HTML, missing media types,
`application/octet-stream`, unknown magic, and mismatched media type or magic
are rejected. Invalid data is never persisted or placed in ETS.

Persisted favicon data is sniffed again when loaded. Unrecognized legacy data
is treated as a cache miss.

## Favicon proxy scope

`GET /favicon/:domain` lowercases the domain. The proxy reads storage or
fetches upstream only for a domain that has a `Website` row. Other domains get
`204 No Content` with `cache-control: no-store`.

When no source has an icon, the proxy caches the miss in ETS for 30 minutes
and answers `204` with a 30-minute public cache. The `<img>` error event
still fires, so the UI shows the letter fallback. The 204 status keeps the
browser console free of failed requests.

The ETS hot cache holds at most 1,000 entries (`:favicon_cache_max_entries`).
When it is full, expired entries go first, then arbitrary entries.

## Test strategy

The focused transport tests cover mixed A and AAAA answer sets, per-family DNS
errors versus NODATA, one family failing while the other answers, IPv4-mapped and obsolete translated IPv6, assigned and
reserved IPv6 ranges, DNS rebinding, IPv6 Host formatting, TLS hostname
preservation, redirect revalidation, malformed redirect values, loops, hop
limits, and downgrade handling. Real local TCP fixtures prove excessive
`Content-Length` is rejected before body reads, interim response lengths are
ignored, and the client closes an oversized chunked stream while the server is
still writing. Favicon tests independently cover explicit media types, magic
bytes, oversized responses, and private redirect targets.

No additional HTTP dependency is required. Req remains available for the
existing test plug seam, while production transport uses Mint already present
through Req and Finch.

The TypeScript port of this boundary is `lib/outbound-transport`. [docs/development/outbound-transport.md](../development/outbound-transport.md) describes it and its differences.

Last updated: 2026-12-02
