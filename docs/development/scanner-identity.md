# Scanner identity

Site owners allowlist the scanner in a firewall or a bot protection. Some rules match the user agent. Other rules match the TLS fingerprint (JA4) of the client. When a value changes without notice, such a rule blocks the scanner, and the report says "Not measurable".

The public page `/en/scanner-identity` shows the values and a list of changes. This guide tells you where each value lives, how the tests protect it, and how to announce a change.

## Where the values live

| Value | Source | Test |
| --- | --- | --- |
| Scan user agent | `scannerUserAgent` in `packages/scanner/src/identity.ts` | `apps/web/test/scanner-identity.test.tsx` |
| Audit user agent | `auditUserAgent` in `packages/scanner/src/identity.ts` | `apps/web/test/scanner-identity.test.tsx` |
| TLS client settings | `lib/outbound-transport/src/TlsProfile.ts` | `lib/outbound-transport/test/ja4.test.ts` |
| JA4 fingerprint | `scannerJa4` in `lib/outbound-transport/src/TlsProfile.ts` | `lib/outbound-transport/test/ja4.test.ts` |
| Change list | `identityChanges` in `apps/web/src/pages/scanner-identity.ts` | `apps/web/test/scanner-identity.test.tsx` |

Each request to a scanned site goes through `NodeHttpClient` in a runner container. The API Worker sends its outbound requests to the outbound runner, so they use the same client. All requests therefore have one JA4 fingerprint.

## The TLS client settings

`NodeHttpClient` sets these values on its `SecureContext`:

- TLS 1.2 and TLS 1.3.
- The cipher suites, in a fixed order.
- The supported groups and the key shares.
- The signature algorithms, in a fixed order.
- No ALPN extension. The client speaks HTTP/1.1 only.

The values are the defaults of Node 22 with OpenSSL 3.5. The pin keeps the ClientHello the same when a Node or OpenSSL update changes a default. OpenSSL still decides the list of extensions. A test detects a change of that list.

## The tests

`lib/outbound-transport/test/ja4.test.ts` does these checks:

1. It computes the JA4 value of two recorded ClientHello messages. tshark 4.4 (`tls.handshake.ja4`) gave the expected values. This check proves the JA4 code.
2. The client connects to a local TCP server. The server keeps the ClientHello. The test compares its JA4 value with `scannerJa4`.
3. The test changes `tls.DEFAULT_CIPHERS` and `tls.DEFAULT_ECDH_CURVE`, as a runtime update can do. The JA4 value must not change.

`apps/web/test/scanner-identity.test.tsx` compares the newest `live` entry of the change list with the values of the code. The entries hold literal values. When you change a value of the code and do not add an entry, the test fails.

CI runs the tests on the Node version of CI. Production runs the runner image in `apps/scan-runner/src/containerSettings.ts`. Before you update that image, run the check in the new image:

```bash
tooling/transport/check-image-ja4.sh [image]
```

The default image is `RUNNER_IMAGE`. The check needs Docker and no network. It prints the Node version and the JA4 value. It exits with status 1 when the value is not `scannerJa4`.

## Change the identity

A change of a user agent or of the JA4 fingerprint is a change for site owners. The identity page promises an announcement at least 7 days before the deploy. Do these steps:

1. Measure the new value. For JA4, run `check-image-ja4.sh` in the new image, or run `ja4.test.ts` with the new settings.
2. Open a pull request that adds a `planned` entry at the top of `identityChanges`. Give the planned date of the deploy and the new values. Merge it at least 7 days before that date.
3. On the planned date, open the pull request with the change. In the same pull request:
   - change the code;
   - update `scannerJa4` or the user agent constant;
   - change the status of the entry to `live` and set the date.
4. Merge the change. The next deploy publishes the code and the page together.

An urgent security update can need less notice. Then add the `live` entry in the pull request with the change, and say why in the pull request text.
