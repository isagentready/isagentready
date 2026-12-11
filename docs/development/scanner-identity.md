# Scanner identity

Site owners allowlist the scanner in a firewall or a bot protection. Some rules match the user agent. Other rules match the TLS fingerprint (JA4) of the client. When a value changes without notice, such a rule blocks the scanner, and the report says "Not measurable".

The public page `/en/scanner-identity` shows the values and a list of changes. This guide tells you where each value lives, how the tests protect it, and how to announce a change.

## Where the values live

| Value | Source | Test |
| --- | --- | --- |
| Scan user agent | `scannerUserAgent` in `packages/scanner/src/identity.ts` | `apps/web/test/scanner-identity.test.tsx` |
| Audit user agent | `auditUserAgent` in `packages/scanner/src/identity.ts` | `apps/web/test/scanner-identity.test.tsx` |
| TLS client settings | `lib/outbound-transport/src/TlsProfile.ts` | `lib/outbound-transport/test/ja4.test.ts` |
| JA4 fingerprint, host name | `scannerJa4` in `lib/outbound-transport/src/TlsProfile.ts` | `lib/outbound-transport/test/ja4.test.ts` |
| JA4 fingerprint, IPv4 address | `scannerJa4WithoutSni` in `lib/outbound-transport/src/TlsProfile.ts` | `lib/outbound-transport/test/ja4.test.ts` |
| Change list | `identityChanges` in `apps/web/src/pages/scanner-identity.ts` | `apps/web/test/scanner-identity.test.tsx` |

## Which requests have this identity

| Request | Client | User agent | JA4 |
| --- | --- | --- | --- |
| Scan | `NodeHttpClient` in the scan runner | `scannerUserAgent` | `scannerJa4`, or `scannerJa4WithoutSni` for an IPv4 address |
| Direct request of a site audit | `NodeHttpClient` in the audit runner | `auditUserAgent` | The same |
| Ownership check of monitoring (`PROOF_PATH`) | `NodeHttpClient` in the outbound runner | `mint/1.11.0`, the default of `Http1Request.ts` | The same |
| Favicon fallback (`https://<host>/favicon.ico`) | `FetchHttpClient` in the API Worker | None of ours | The fingerprint of Cloudflare |

Node sends no SNI for an IP address (RFC 6066). `NodeHttpClient` checks the host of the URL with `isIP`. An IPv4 address in standard notation, such as `192.0.2.10`, then gives JA4 with `i` in place of `d` and one extension less. A shortened form, such as `127.0.1`, is not an IP for `isIP`, so the client sends it as SNI and the JA4 has `d`. A request over plain HTTP has no JA4.

The page names the ownership check and the favicon fallback. When one of them changes, update the page in the same pull request.

## The TLS client settings

`NodeHttpClient` sets these values on its `SecureContext`:

- TLS 1.2 and TLS 1.3.
- The cipher suites, in a fixed order.
- The supported groups and the key shares.
- The signature algorithms, in a fixed order.
- No ALPN extension. The client speaks HTTP/1.1 only.

The values are the defaults of Node 22 with OpenSSL 3.5. The pin keeps the ClientHello the same when a Node or OpenSSL update changes a default. OpenSSL still decides the list of extensions. A test detects a change of that list.

A runtime that does not know a pinned setting reacts in one of two ways:

- OpenSSL refuses an unknown signature algorithm, or a cipher list with no known cipher. Then `createSecureContext` fails, and each HTTPS request fails at the connect with the TLS reason `ERR_TLS_PROFILE_UNSUPPORTED`. The scan reports a TLS error, and the runner does not crash.
- OpenSSL drops an unknown cipher from a list that has other known ciphers. It also drops an unknown group with `?`. Then the client sends a changed ClientHello. The JA4 test and the image check detect the change.

## The tests

`lib/outbound-transport/test/ja4.test.ts` does these checks:

1. It computes the JA4 value of three recorded ClientHello messages. tshark 4.4 (`tls.handshake.ja4`) gave the expected values. This check proves the JA4 code. The parser refuses a short or a malformed record.
2. The client connects to a local TCP server. The server keeps the ClientHello. The test compares its JA4 value with `scannerJa4`, and with `scannerJa4WithoutSni` for an IPv4 address.
3. JA4 does not read the offered groups. The test therefore also compares the `supported_groups` and `key_share` lists with the pinned groups.
4. The test changes `tls.DEFAULT_CIPHERS` and `tls.DEFAULT_ECDH_CURVE`, as a runtime update can do. The JA4 value and the groups must not change.

`lib/outbound-transport/test/tls-profile.test.ts` adds an unknown signature algorithm. The connect must fail with a typed TLS error.

`apps/web/test/scanner-identity.test.tsx` compares the newest `live` entry of the change list with the values of the code. The entries hold literal values. When you change a value of the code and do not add an entry, the test fails. The test also reads the rendered text of the page in English and Dutch: each value and each change entry must show.

CI runs the tests on the Node version of CI. Production runs the runner image in `apps/scan-runner/src/containerSettings.ts`. Before you update that image, run the check in the new image:

```bash
tooling/transport/check-image-ja4.sh [image]
```

The default image is `RUNNER_IMAGE`. The check needs Docker and no network. It prints the Node version, the JA4 value for a host name, the offered groups and the key shares. It exits with status 1 when one of them differs from `TlsProfile.ts`, or when the client fails before it sends a ClientHello.

## Change the identity

A change of a user agent or of the JA4 fingerprint is a change for site owners. The identity page promises an announcement at least 7 days before the deploy. Do these steps:

1. Measure the new value. For JA4, run `check-image-ja4.sh` in the new image, or run `ja4.test.ts` with the new settings.
2. Open a pull request that adds a `planned` entry at the top of `identityChanges`. Give the planned date of the deploy and the new values. Merge it at least 7 days before that date.
3. On the planned date, open the pull request with the change. In the same pull request:
   - change the code;
   - update `scannerJa4`, `scannerJa4WithoutSni` or the user agent constant;
   - change the status of the entry to `live` and set the date.
4. Merge the change. The next deploy publishes the code and the page together.

An urgent security update can need less notice. Then add the `live` entry in the pull request with the change, and say why in the pull request text.
