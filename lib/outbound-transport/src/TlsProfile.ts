/**
 * The TLS client parameters of the scanner. Site owners allowlist the
 * scanner by its JA4 fingerprint, so a runtime update must not change the
 * ClientHello. The values pin the defaults of Node 22 with OpenSSL 3.5 in
 * the order that it sends them.
 *
 * `test/ja4.test.ts` measures the JA4 fingerprint of the client against a
 * local TLS server and compares it with `scannerJa4`. The public scanner
 * identity page shows `scannerJa4`. A change of the fingerprint follows
 * the procedure in `docs/development/scanner-identity.md`.
 */

/** The TLS 1.3 and TLS 1.2 cipher suites, in the order of the ClientHello. */
export const cipherSuites: ReadonlyArray<string> = [
  "TLS_AES_256_GCM_SHA384",
  "TLS_CHACHA20_POLY1305_SHA256",
  "TLS_AES_128_GCM_SHA256",
  "ECDHE-RSA-AES128-GCM-SHA256",
  "ECDHE-ECDSA-AES128-GCM-SHA256",
  "ECDHE-RSA-AES256-GCM-SHA384",
  "ECDHE-ECDSA-AES256-GCM-SHA384",
  "DHE-RSA-AES128-GCM-SHA256",
  "ECDHE-RSA-AES128-SHA256",
  "DHE-RSA-AES128-SHA256",
  "ECDHE-RSA-AES256-SHA384",
  "DHE-RSA-AES256-SHA256",
  "DHE-DSS-AES256-GCM-SHA384",
  "DHE-RSA-AES256-GCM-SHA384",
  "ECDHE-ECDSA-CHACHA20-POLY1305",
  "ECDHE-RSA-CHACHA20-POLY1305",
  "DHE-RSA-CHACHA20-POLY1305",
  "ECDHE-ECDSA-AES256-CCM",
  "DHE-RSA-AES256-CCM",
  "ECDHE-ECDSA-ARIA256-GCM-SHA384",
  "ECDHE-ARIA256-GCM-SHA384",
  "DHE-DSS-ARIA256-GCM-SHA384",
  "DHE-RSA-ARIA256-GCM-SHA384",
  "DHE-DSS-AES128-GCM-SHA256",
  "ECDHE-ECDSA-AES128-CCM",
  "DHE-RSA-AES128-CCM",
  "ECDHE-ECDSA-ARIA128-GCM-SHA256",
  "ECDHE-ARIA128-GCM-SHA256",
  "DHE-DSS-ARIA128-GCM-SHA256",
  "DHE-RSA-ARIA128-GCM-SHA256",
  "ECDHE-ECDSA-AES256-SHA384",
  "DHE-DSS-AES256-SHA256",
  "ECDHE-ECDSA-AES128-SHA256",
  "DHE-DSS-AES128-SHA256",
  "ECDHE-ECDSA-AES256-SHA",
  "ECDHE-RSA-AES256-SHA",
  "DHE-RSA-AES256-SHA",
  "DHE-DSS-AES256-SHA",
  "ECDHE-ECDSA-AES128-SHA",
  "ECDHE-RSA-AES128-SHA",
  "DHE-RSA-AES128-SHA",
  "DHE-DSS-AES128-SHA",
  "AES256-GCM-SHA384",
  "AES256-CCM",
  "ARIA256-GCM-SHA384",
  "AES128-GCM-SHA256",
  "AES128-CCM",
  "ARIA128-GCM-SHA256",
  "AES256-SHA256",
  "AES128-SHA256",
  "AES256-SHA",
  "AES128-SHA",
];

/**
 * The supported groups in OpenSSL 3.5 syntax. `*` marks a group with a key
 * share in the ClientHello, `/` separates the preference tuples, and `?`
 * skips a group that the runtime does not know.
 */
export const supportedGroups =
  "?*X25519MLKEM768 / ?*X25519:?secp256r1 / ?X448:?secp384r1:?secp521r1 / ?ffdhe2048:?ffdhe3072";

/**
 * The group IDs that `supportedGroups` offers on the runner image, in the
 * order of the ClientHello: X25519MLKEM768, X25519, secp256r1, X448,
 * secp384r1, secp521r1, ffdhe2048 and ffdhe3072. JA4 does not read them,
 * so the tests and the image check compare them.
 */
export const offeredGroupIds: ReadonlyArray<number> = [
  0x11ec, 0x001d, 0x0017, 0x001e, 0x0018, 0x0019, 0x0100, 0x0101,
];

/** The group IDs that have a key share in the ClientHello, in order (X25519MLKEM768, then X25519). */
export const keyShareGroupIds: ReadonlyArray<number> = [0x11ec, 0x001d];

/** The signature algorithms, in the order of the ClientHello. */
export const signatureAlgorithms: ReadonlyArray<string> = [
  "mldsa65",
  "mldsa87",
  "mldsa44",
  "ecdsa_secp256r1_sha256",
  "ecdsa_secp384r1_sha384",
  "ecdsa_secp521r1_sha512",
  "ed25519",
  "ed448",
  "ecdsa_brainpoolP256r1tls13_sha256",
  "ecdsa_brainpoolP384r1tls13_sha384",
  "ecdsa_brainpoolP512r1tls13_sha512",
  "rsa_pss_pss_sha256",
  "rsa_pss_pss_sha384",
  "rsa_pss_pss_sha512",
  "rsa_pss_rsae_sha256",
  "rsa_pss_rsae_sha384",
  "rsa_pss_rsae_sha512",
  "rsa_pkcs1_sha256",
  "rsa_pkcs1_sha384",
  "rsa_pkcs1_sha512",
  "ecdsa_sha224",
  "rsa_pkcs1_sha224",
  "dsa_sha224",
  "dsa_sha256",
  "dsa_sha384",
  "dsa_sha512",
];

/**
 * The ALPN protocols. The client speaks HTTP/1.1 only and sends no ALPN
 * extension, so the JA4 ALPN field is `00`.
 */
export const alpnProtocols: ReadonlyArray<string> = [];

/** The lowest and highest TLS version. */
export const tlsVersions = { min: "TLSv1.2", max: "TLSv1.3" } as const;

/** The JA4 fingerprint of the ClientHello for a URL with a host name. */
export const scannerJa4 = "t13d521100_b262b3658495_8e6e362c5eac";

/**
 * The JA4 fingerprint of the ClientHello for a URL with an IPv4 address in
 * standard notation.
 * Node sends no SNI for an IP address (RFC 6066), so JA4 has `i` and one
 * extension less.
 */
export const scannerJa4WithoutSni = "t13i521000_b262b3658495_8e6e362c5eac";
