# Outbound transport (TypeScript)

Status: phase 4 of the migration plan. Date: 2026-12-02.

`lib/outbound-transport` is the security boundary for each HTTP request to a destination that a user supplies. It is a port of `Isagentready.OutboundTransport` for Node. The scan runner container uses it. [The fetcher specification](../features/fetcher-spec.md) defines the boundary. This document describes the port, the differences to the Elixir stack, and the proofs.

## Design

The package has the same seam as the Elixir code. Policy code sits above three interfaces. Each interface has a Node implementation and a replay implementation.

```text
OutboundTransport (policy, Effect)         src/OutboundTransport.ts
  URL validation, address policy, pinning, redirects, retries,
  body limit, gzip, deadlines, header rules
        |                 |                 |
   HttpClient          Resolver          TcpProbe          src/HttpClient.ts, Resolver.ts, TcpProbe.ts
        |                 |                 |
   node/NodeHttpClient  node/NodeResolver  node/NodeTcpProbe     the real seams
   replay/Replay        replay/Replay      replay/Replay         the recorded seams
```

| Module | Port of |
| --- | --- |
| `OutboundTransport.ts` | `request/3`, `validate_url/2`, `resolve_public_destination/2`, `tcp_reachable?/2` |
| `AddressPolicy.ts` | `globally_routable?/1` |
| `IpAddress.ts` | `inet:parse_address/1`, `parse_ipv4strict_address/1`, `parse_ipv6strict_address/1`, `inet:ntoa/1` (OTP 28) |
| `Uri.ts` | `uri_string:parse/1` (OTP 28), `URI.new/1`, `URI.merge/2`, `URI.to_string/1` |
| `Gzip.ts` | `inflate_gzip/2` |
| `HttpClient.ts` | `OutboundTransport.MintClient` (the seam) |
| `node/Http1Request.ts` | The request side of `Mint.HTTP1` 1.11.0 |
| `node/Http1Decoder.ts` | The response side of `Mint.HTTP1` 1.11.0 |
| `node/NodeHttpClient.ts` | `Mint.HTTP.connect/4` in passive mode, with `node:net` and `node:tls` |
| `node/NodeResolver.ts` | `system_family_resolver/2` (`:inet_res`), with the c-ares resolver of Node |
| `replay/Recording.ts`, `replay/Replay.ts` | The recording format and the replay rules of the format |
| `replay/Parity.ts` | The comparison of the attempts of the port with a recording |

The policy code is an Effect program. It fails with one `Schema.TaggedError` for each Elixir error term. It has no `throw`.

### Why the port has its own HTTP/1 client

The Node clients (`node:http`, undici) parse responses with llhttp. llhttp accepts and refuses other input than Mint. For example, Mint refuses a header with a space before the colon (`invalid_header`) and data after the response (`unexpected_data`). In the golden set, 31 of 500 sites send such a response. The scan result of these sites depends on the error. `node:http` also adds a `Connection` header. The Node client therefore writes the request bytes itself, and `Http1Decoder` is a port of the Mint decoder. The client uses Node only for TCP and TLS.

### Pinning

The transport resolves the host one time for each hop. It validates every A and AAAA answer, then pins the connection to the first answer. The client receives an IP literal, the port and the URL host:

- `node:net` connects to the IP literal. The `lookup` function of the socket refuses each call, so Node cannot resolve a name.
- `node:tls` uses the URL host for SNI and for `checkServerIdentity`. For an IP literal host, Node sends no SNI and checks the IP address in the certificate.
- The `host` header holds the URL host. An IPv6 literal is in brackets, and a port that is not the default follows the brackets.

### The host name localhost

`outboundTransportLayer` refuses `localhost` before it resolves the name. Each deployed app uses this layer. `localOutboundTransportLayer` resolves the name. The address policy is the same: a loopback address passes only when it is in `trustedAddresses`. Only `pnpm scan --allow-private-network` uses the local layer.

## Options

| Elixir option | TypeScript option | Default |
| --- | --- | --- |
| `:headers` | `headers` | `[]` |
| `:body` | `body` (string or bytes) | `""` |
| `:connect_timeout` | `connectTimeoutMillis` | 5 000 |
| `:receive_timeout` | `receiveTimeoutMillis` | 10 000 |
| `:total_timeout` | `totalTimeoutMillis` | `null` (no deadline) |
| `:max_body_size` | `maxBodySize` | 2 000 000 |
| `:max_redirects` | `maxRedirects` | 5 |
| `:max_retries` | `maxRetries` | 1 |
| `:max_request_body_size` | `maxRequestBodySize` | 65 536 |
| `:read_response_body` | `readResponseBody` (`true`, `false`, `"success"`) | `true` |
| `:same_origin` | `sameOrigin` | none |
| `:redirect_validator` | `redirectValidator`: returns the refusal reason, or `undefined` | none |
| `:allow_https_downgrade` | `allowHttpsDowngrade` | `false` |
| `:trusted_addresses` | `trustedAddresses` | `[]` |
| `:http_client`, `:family_resolver`, `:tcp_probe` | the `HttpClient`, `Resolver` and `TcpProbe` services | the Node layers |
| `:resolver` (one function for both families) | none: a test gives a `Resolver` | |
| `:request_fun` | none: a test gives a scripted `HttpClient` | |

The favicon policy of `FaviconCache` uses these options: `connectTimeoutMillis: 5000`, `receiveTimeoutMillis: 5000`, `maxBodySize: 100000`, `maxRedirects: 3`, `maxRetries: 0`, `allowHttpsDowngrade: false` and an `accept` header with the raster types. The media type and magic byte checks stay with the favicon code, not in the transport.

The Elixir transport has no deadline when the caller gives none. The port keeps that default. The receive timeout applies to each read, so a server that sends one byte for each read can hold a request without a deadline. Each caller must give `totalTimeoutMillis`. The scanner fetcher gives 20 000, and the scan runner does the same.

## Errors

| Elixir term | Tagged error (`@isagentready/outbound-transport/...`) |
| --- | --- |
| `:invalid_url` | `InvalidUrl` |
| `:invalid_scheme` | `InvalidScheme` |
| `:missing_host` | `MissingHost` |
| `:url_has_credentials` | `UrlHasCredentials` |
| `:invalid_port` | `InvalidPort` (also each text that `URI.new/1` refuses) |
| `:private_ip` | `PrivateAddress` |
| `:dns_resolution_failed` | `DnsResolutionFailed` (`validateUrl` and `resolvePublicDestination`; `request` reports `TransportError` `nxdomain`) |
| `:redirect_loop` | `RedirectLoop` |
| `:too_many_redirects` | `TooManyRedirects` |
| `:invalid_redirect` | `InvalidRedirect` |
| `:redirect_downgrade` | `RedirectDowngrade` |
| `:cross_origin_redirect` | `CrossOriginRedirect` |
| `:post_redirect_not_allowed` | `PostRedirectNotAllowed` |
| `{:error, reason}` of the redirect validator | `RedirectRefused { reason }` |
| `:redirect_policy_failed` | `RedirectPolicyFailed` |
| `{:body_too_large, limit}` | `BodyTooLarge { limit }` |
| `:invalid_content_length` | `InvalidContentLength` |
| `{:unsupported_content_encoding, encoding}` | `UnsupportedContentEncoding { encoding }` |
| `:invalid_content_encoding` | `InvalidContentEncoding` |
| `{:request_body_too_large, limit}` | `RequestBodyTooLarge { limit }` |
| `:request_body_not_allowed` | `RequestBodyNotAllowed` |
| `:invalid_total_timeout` | `InvalidTotalTimeout` |
| `%Req.TransportError{reason: r}` | `TransportError { reason: r }` |
| `:invalid_request_body`, `:invalid_redirect_validator`, `:invalid_redirect_policy_response` | none: the types refuse these inputs |

`elixirTerm(error)` gives the Elixir text of a failure. `TransportError.reason` follows the table of section Terms of the recording format: a protocol error of Mint is `transport_error`, a TLS failure is `tls_error`, and a socket reason keeps its name (`timeout`, `closed`, `econnrefused`, `ehostunreach` and others). The client reports these reasons as `PosixReason`, `TlsReason`, `ProtocolReason` and `OtherReason`.

A same-origin redirect to a scheme without a default port (for example `mailto:`) raises `FunctionClauseError` in the Elixir transport. The port dies with a defect at the same point.

## The interface for the scanner fetcher

The scanner fetcher (`packages/scanner/src/fetcher.ts`, branch `feat/scanner-foundation`) expects an `OutboundTransport` service with one method, `exchange`. The transport package does not import the scanner. A thin adapter in `apps/scan-runner` connects the two. These items do not map one to one:

| Scanner | Transport | Adapter |
| --- | --- | --- |
| `exchange(request)` | `request(url, method, options)` | Pass the fields of `TransportRequest` as options |
| `TransportRequest.body: string \| undefined` | `body?: string \| Uint8Array` | Pass `undefined` as no body |
| `redirectValidator: (url) => RequestRefused \| undefined` | `redirectValidator: (url) => string \| undefined` | Return the `reason` of the refusal |
| `TransportResponse.final_url` | `TransportResponse.finalUrl` | Rename |
| `RequestRefused { reason }` (one error for the URL and redirect refusals) | one tagged error for each refusal | Map the tag to the Elixir atom with `elixirTerm` |
| `InvalidResponse { reason }` | `InvalidContentLength`, `InvalidContentEncoding`, `UnsupportedContentEncoding` | Map to the reason; the encoding name of `UnsupportedContentEncoding` has no field in `InvalidResponse` |
| `BodyTooLarge`, `TransportError` | same fields | Map the tag |
| `RedirectRefused { reason }` with any text | `RequestRefused.reason` takes a fixed list | Accept only the reasons of the scanner validator (`cross_site_redirect`) |
| `tcpReachable(url, connectTimeoutMillis)` | `tcpReachable(url, { connectTimeoutMillis })` | Pass the option |
| none | `RequestBodyTooLarge`, `RequestBodyNotAllowed`, `InvalidTotalTimeout`, `RedirectPolicyFailed` | The fetcher never sends these inputs; map them to a defect |

## Differences to the Elixir stack

Each difference below gives its effect on a scan result. "Measured" means a test or a run shows it. "Inferred" means the code shows it, without a measurement.

| Area | Elixir (Mint on OTP 28) | Node port | Effect on scan results |
| --- | --- | --- | --- |
| Request bytes | Lower case names, `user-agent: mint/1.11.0` and `host` added in front when absent, no `Connection` header | The same bytes (measured: the socket test compares the bytes) | None |
| Header order as sent | The order of the transport | The same order (measured on 24 050 recorded attempts) | None |
| Response parsing | Mint decoder | Port of the Mint decoder (measured: 324 byte streams give the same events and errors) | None for the cases in the fixture |
| Read batching | One `recv` returns the bytes of one socket read; `recbuf` 16 384 | One read returns the bytes that Node has buffered (up to 64 KiB) | Mint drops the events of a read that ends with an error. When an error follows a complete response in the same read (for example `unexpected_data` after a 204 with a body), the result depends on how the bytes arrive. Rare (inferred) |
| HTTP version | HTTP/1.1 only (`protocols: [:http1]`) | HTTP/1.1 only | None |
| Connection reuse | One connection for each attempt | One connection for each attempt | None |
| TLS versions | TLS 1.2 and 1.3 | TLS 1.2 and 1.3 | None (inferred) |
| Trust store | `:public_key.cacerts_get/0`: the store of the operating system | The union of the system store (`tls.getCACertificates("system")`) and the bundled Mozilla store of Node (`"bundled"`). See "Trust set in the container" | A site with a certificate that one store trusts and the other does not gives `tls_error` on one side. Rare (inferred) |
| Chain checks | `depth: 4` and a partial chain function: an intermediate in the store ends the chain | OpenSSL defaults: no depth limit of 4, no partial chain | A chain with more than 4 intermediates passes in Node. A chain that ends at a trusted intermediate fails in Node. Rare (inferred) |
| SNI for an IP literal host | Sends the IP text as SNI | Sends no SNI (Node refuses an IP as server name) | A server that needs the IP as SNI can answer differently. Rare (inferred) |
| Cipher suites | The OTP default list | A fixed list in `TlsProfile.ts`: the defaults of Node 22 with OpenSSL 3.5. See [Scanner identity](scanner-identity.md) | A server with only old ciphers can fail on one side. Rare (inferred) |
| TLS error reason | `{:tls_alert, _}`, `{:bad_cert, _}` | OpenSSL codes | Both give `tls_error`. A server that closes the handshake gives `closed` on both sides (inferred) |
| Connect timeout | `:ssl.connect/4` covers TCP and TLS with one timeout | One timer covers TCP and TLS (measured with a silent TLS server) | None |
| Receive timeout | For each `recv` | For each read (measured) | None |
| Total deadline | `Task.yield/2`, then the task dies and the socket closes, in any phase | `Effect.timeoutOrElse`; the interruption stops the connect, the TLS handshake, the request write or a read, and closes the socket (measured) | None |
| DNS | `:inet_res`, A then AAAA, 2 s timeout, 3 tries, no hosts file | c-ares `resolve4` then `resolve6`, 2 s timeout, 3 tries, no hosts file | The same answers from the same name servers. `:inet_res` applies the search list of `resolv.conf` to names without dots; `resolve4` does not. A scan host always has a dot (inferred) |
| Header values | Binaries | Bytes in the client; the response map holds UTF-8 text, or Latin-1 for invalid UTF-8 | The `Location` check uses the bytes, as Elixir does. A checker that reads a header with invalid UTF-8 sees other characters (inferred) |
| Gzip | `zlib` with window bits 31: the first member, trailing bytes ignored | The member header, raw inflate and the CRC-32 and size check (measured: 27 reference cases) | None |
| URL parser | `uri_string` of OTP 28 accepts a port with more than 5 digits; OTP 29 refuses it | OTP 28 rules (measured) | None: both refuse such a URL with `invalid_port`, at the parse (OTP 29) or at the port check (OTP 28) |
| Redirect validator | Any return value; a raise is `:redirect_policy_failed` | A function that returns a reason; an exception is `RedirectPolicyFailed` | None |


## Trust set in the container

The Node client trusts the union of two stores (`trustedCertificates` in `src/node/NodeHttpClient.ts`):

- `"system"`: the store of the operating system. On Linux, Node reads it from the OpenSSL paths (`/etc/ssl/certs`).
- `"bundled"`: the Mozilla root store that Node ships.

The runner containers build from `RUNNER_IMAGE` (`apps/scan-runner/src/containerSettings.ts`): `node:22.23.5-slim`, pinned by digest. Without an `image`, Alchemy builds from `node:22-slim`, a tag that moves. The image has no `ca-certificates` package and no `/etc/ssl/certs`. Measured on 2026-12-02:

| Store | Certificates |
| --- | --- |
| `system` | 0 |
| `bundled` | 116 |
| Trust set of the transport | 116 |

So in production the trust set is the Mozilla store of the Node version in the image. A change of `RUNNER_IMAGE` can change it, so the trust set changes only with a commit. On macOS, the system store holds only the certificates that a user or an administrator added, which is why the client takes the union.

`tooling/transport/check-image-trust.sh [image] [public host]` checks an image (default: `RUNNER_IMAGE`): inside the image, the trust set must accept a public site and refuse a self-signed certificate. It needs Docker, `openssl` on the host and network access, so it is a manual check before a change of the image or the Node version, not a CI test.

`tooling/transport/check-image-ja4.sh [image]` checks the JA4 fingerprint of the client inside an image. See [Scanner identity](scanner-identity.md).

## Proofs

### Reference answers of the Elixir code

`lib/outbound-transport/test/reference/generate.exs` runs in the Elixir container and writes the answers of the Elixir code for random and hand-written inputs. `test/reference.test.ts` compares each answer.

```bash
POSTGRES_PORT=0 docker compose run --rm -e MIX_ENV=test web \
  mix run --no-start lib/outbound-transport/test/reference/generate.exs
```

| Fixture | Inputs | Result (measured) |
| --- | --- | --- |
| `addresses.json` | 10 077 addresses: random IPv4 and IPv6, the boundaries of each range and prefix, random addresses in each range, the embedded IPv4 forms | Same classification and same `inet:ntoa/1` text |
| `ip-parse.json` | 2 529 texts: short, octal, hexadecimal, signed, scoped and broken forms | Same result of the three parsers |
| `uri.json` | 1 562 URLs and 186 redirect merges | Same fields, same text, same destination result, same merge |
| `gzip.json` | 27 bodies: valid, truncated, corrupt, bombs, trailing data, two members | Same body or error |
| `http1.json` | 324 byte streams in chunks, 250 of them random | Same events and errors for each read |

The first run found one difference: OTP 28 accepts a port with more than 5 digits and OTP 29 refuses it. The fixture comes from OTP 28, the runtime of the transport, and the port follows it.

### Tests

`pnpm test` runs these tests of the package:

- `test/policy.test.ts`: the tests of `outbound_transport_test.exs`, `http_client_seam_test.exs` and the transport tests of `fetcher_test.exs`, on a scripted client.
- `test/node-client.test.ts`: the Node client against local TCP and TLS servers on 127.0.0.1. It covers the request bytes, DNS rebinding with a pinned socket and TCP probe, SNI and the certificate check, an excessive `Content-Length` before the body, an oversized chunked body while the server still writes, interim responses, HEAD and 304, the receive and connect timeouts and the total deadline.
- `test/limits.test.ts`: 50 000 chunks in one read, 20 000 interim responses, a URL of 500 000 characters and 200 000 dot segments. These inputs overflowed the stack before the loops replaced the recursion.
- `test/recordings.test.ts`: the replay seams and the parity check on two synthetic recordings.

### DNS answers in a replay

A replay uses each recorded DNS answer of a host and a family one time, in the recorded order. A lookup after the last answer is a DNS miss in the report, because the recording does not hold it. The lookup still gets the last answer that finished. A host without such an answer gives no answer.

A scanner change can add a request that the recording does not hold. That request also resolves its host and takes the next recorded answer. So the recorded requests can need more answers than the recording holds, and the repeat gives them one.

The replay sees the host of a lookup, not its request. When the recorded answers of one host differ, an added request can still move an answer to another request.

### Synthetic recordings

`lib/outbound-transport/test/recordings/generate.exs` scans two local fixture sites with the Elixir recorder. Every host name resolves to 127.0.0.1, so nothing leaves the machine. The public test lane replays the recordings.

```bash
POSTGRES_PORT=0 docker compose run --rm -e MIX_ENV=test web \
  mix run --no-start lib/outbound-transport/test/recordings/generate.exs
```

### The parity lane

The real recordings stay outside the public repository. The parity lane reads them from a directory:

```bash
OUTBOUND_TRANSPORT_RECORDINGS=/path/to/recordings \
OUTBOUND_TRANSPORT_PARITY_REPORT=/tmp/outbound-transport-parity.json \
  pnpm test:parity
```

Without `OUTBOUND_TRANSPORT_RECORDINGS` the lane does not start (exit code 2). The test names hold no site names.

For each recorded transport request, the lane runs `request` with the URL, the method, the caller headers and the body of the first recorded attempt. The replay seams answer from the recording. The lane compares each attempt of the port with the recorded attempts: the order, the method, the URL, the address, the port and the headers. The recording does not hold the options of a request, so the lane tries the option sets of the Elixir fetcher in this order: retry; no retry; retry and same origin; no retry and same origin. It reports the first set that gives the recorded attempts. A request with no matching set is a difference.

Limits of the lane:

- A request that fails before its first attempt (a DNS failure, a refused address) has no HTTP entry in a recording. The lane cannot compare it.
- For each DNS query, the lane takes the last recorded answer for the host and the family before the next recorded attempt of the request.
- An option set can match by chance: a request without a retryable error gives the same attempts with and without retries.

Results (measured, one run each, on 2026-12-02):

| Set | Recordings | Requests | Attempts | Differences | Time |
| --- | --- | --- | --- | --- | --- |
| The 20 recordings of `test/fixtures/scan-recordings` | 20 | 708 | 818 | 0 | 2 s |
| The golden set | 500 | 21 132 | 24 050 | 0 | 78 s |

On the golden set, 20 210 requests matched with retries, 416 without retries and 506 with retries and the same-origin rule. A changed header order in the port (the `host` header after `accept-encoding`) made all 708 requests of the 20 recordings fail the lane, so the lane detects a change of the request.

### Mutation testing

```bash
pnpm exec fallow mutation lib/outbound-transport/src/AddressPolicy.ts \
  lib/outbound-transport/src/OutboundTransport.ts \
  --runner-config lib/outbound-transport/mutation/vite.config.ts
```

The mutation runner cannot load the projects of the root Vitest config, so `mutation/vite.config.ts` runs the package tests as one project.

Results (measured, 2026-12-02):

| Run | Mutants | Killed or timed out | Survived | No coverage |
| --- | --- | --- | --- | --- |
| First run | 650 | 571 | 67 | 12 |
| After the fixes | 610 | 566 | 38 | 6 |

The address policy has no surviving mutant. In the redirect handling, the first run found unreachable code (a second parse of the merged URL, an origin branch for an `http` or `https` URI without a port, and the method change of `redirect_method/2`) and missing tests (an origin that differs only in the scheme, negative limits, a reference without a host). The fixes removed the code and added the tests. Six mutants of the redirect handling survive. They are equivalent:

- The UTF-8 check of the `Location` value (1 mutant): the URI parser refuses each character outside ASCII, so an invalid UTF-8 value gives `invalid_redirect` without the check.
- The failure checks after the merge (4 mutants): a merge on an absolute base and the text of a merged URI with a host and an absolute path cannot fail.
- The message of the defect for a scheme without a default port (1 mutant).

The other survivors are outside the address policy and the redirect handling. They are in the header map, the content-length pattern, the host label check and the request path. The reference fixtures cover these functions.

## Known gaps

- The replay implements the `instant` timing of the format. The `recorded` timing, which waits for the recorded latency of each answer, is not in the port. The parity lane does not need it: it compares requests, not timeouts.
- An `ETIMEDOUT` of the operating system maps to `etimedout`, as in Erlang, and gets no retry. The connect and receive timers of the transport give `timeout`, which gets one retry.

- The parity lane compares the requests, not the decisions after the last attempt (the body limit, the gzip result). The reference fixtures and the policy tests cover these decisions.
- The Node client has no test against a real third-party site. Tests must not scan third-party sites. The stack lane sends one request to `example.com` from the container, as phase 0 did.
