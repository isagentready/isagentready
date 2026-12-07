import { usableSecret } from "@isagentready/rendering/download-token";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";

/**
 * The HMAC secrets of the download tokens, comma separated: the first signs,
 * each verifies. Without the secret, no token verifies and the report-ready
 * step sends no link; the renders still run.
 */
const REPORT_DOWNLOAD_SECRETS = "REPORT_DOWNLOAD_SECRETS";

export const downloadSecretsConfig = Effect.map(
  Config.option(Config.Redacted(REPORT_DOWNLOAD_SECRETS)),
  (value) => {
    const secrets = Option.match(value, {
      onNone: () => [],
      onSome: (secret) => Str.split(",")(Redacted.value(secret)),
    });
    // A secret under 32 bytes is left out; the other secrets still sign and verify.
    return Arr.filter(secrets, usableSecret);
  },
);
