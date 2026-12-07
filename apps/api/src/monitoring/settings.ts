/**
 * The configuration of monitoring in the Worker: the five secrets, the
 * e-mail API key (`RESEND_API_KEY`), the public origin and the webhook
 * scheme rule. The e-mail API key is a secret like the other five.
 *
 * A missing or bad secret does not stop the Worker. The settings keep the
 * parse failure, the log names the secret (never its value), and each
 * monitoring route that needs the secrets answers `503`. The rest of the
 * API, and the monitoring reads that need no secret, keep working. A deploy
 * with a typing error in one secret then breaks monitoring writes only, not
 * the public scan API.
 */
import { testFlag } from "../config/testLane.ts";
import { InvalidSecrets } from "@isagentready/monitoring/Errors";
import {
  type MonitoringSecretsShape,
  parseMonitoringSecrets,
  type SecretTexts,
} from "@isagentready/monitoring/Secrets";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Str from "effect/String";

/** The names of the five secrets, in the order of `SecretTexts`. */
const MONITORING_SECRET_NAMES = {
  accessDigestKeys: "ACCESS_DIGEST_KEYS",
  linkKeys: "MONITORING_LINK_KEYS",
  challengeKey: "OWNERSHIP_CHALLENGE_KEY",
  webhookKey: "WEBHOOK_SECRET_KEY",
  eventSecretKeys: "EVENT_SECRET_KEYS",
} as const satisfies Record<keyof SecretTexts, string>;

/** The public origin of the site, without a trailing slash. */
const DEFAULT_BASE_URL = "https://isagentready.com";

interface MonitoringSettings {
  readonly secrets: Result.Result<MonitoringSecretsShape, InvalidSecrets>;
  readonly baseUrl: string;
  /** True only in a test stage with `MONITORING_ALLOW_HTTP_WEBHOOKS=1`. */
  readonly allowHttpWebhooks: boolean;
  readonly resendApiKey: Option.Option<Redacted.Redacted<string>>;
}

const SECRET_FIELDS: ReadonlyArray<keyof SecretTexts> = [
  "accessDigestKeys",
  "linkKeys",
  "challengeKey",
  "webhookKey",
  "eventSecretKeys",
];

type SecretValues = { readonly [K in keyof SecretTexts]: Option.Option<string> };

/** The parsed secrets, or the failure that names the first missing or bad secret. */
const parseSecretValues = (
  values: SecretValues,
): Result.Result<MonitoringSecretsShape, InvalidSecrets> => {
  const missing = Arr.findFirst(SECRET_FIELDS, (field) => Option.isNone(values[field]));
  if (Option.isSome(missing)) {
    return Result.fail(
      new InvalidSecrets({ message: `${MONITORING_SECRET_NAMES[missing.value]}: missing` }),
    );
  }
  const text = (field: keyof SecretTexts): string => Option.getOrElse(values[field], () => "");
  return parseMonitoringSecrets({
    accessDigestKeys: text("accessDigestKeys"),
    linkKeys: text("linkKeys"),
    challengeKey: text("challengeKey"),
    webhookKey: text("webhookKey"),
    eventSecretKeys: text("eventSecretKeys"),
  });
};

/** `re_` and 1 to 252 characters without white space or a control character. */
const RESEND_KEY = /^re_[\x21-\x7e]{1,252}$/u;

/** True when `value` matches the Resend API key format. */
export const isResendApiKey = (value: string): boolean => RESEND_KEY.test(value);

/** The secrets, failed also when `RESEND_API_KEY` is missing or malformed. */
const withResendKey = (
  secrets: Result.Result<MonitoringSecretsShape, InvalidSecrets>,
  resendApiKey: Option.Option<string>,
): Result.Result<MonitoringSecretsShape, InvalidSecrets> => {
  if (Result.isFailure(secrets)) {
    return secrets;
  }
  if (Option.isNone(resendApiKey)) {
    return Result.fail(new InvalidSecrets({ message: "RESEND_API_KEY: missing" }));
  }
  return RESEND_KEY.test(resendApiKey.value)
    ? secrets
    : Result.fail(new InvalidSecrets({ message: "RESEND_API_KEY: invalid" }));
};

const secretValue = (name: string): Effect.Effect<Option.Option<string>> =>
  Config.option(Config.Redacted(name)).pipe(
    Effect.map(Option.map(Redacted.value)),
    Effect.orElseSucceed(() => Option.none()),
  );

/**
 * Reads the settings one time, when the Worker starts. A failure of the
 * secrets goes to the log with the name of the secret.
 */
export const loadMonitoringSettings: Effect.Effect<MonitoringSettings> = Effect.gen(function* () {
  const resendText = yield* secretValue("RESEND_API_KEY");
  const secrets = withResendKey(
    parseSecretValues({
      accessDigestKeys: yield* secretValue(MONITORING_SECRET_NAMES.accessDigestKeys),
      linkKeys: yield* secretValue(MONITORING_SECRET_NAMES.linkKeys),
      challengeKey: yield* secretValue(MONITORING_SECRET_NAMES.challengeKey),
      webhookKey: yield* secretValue(MONITORING_SECRET_NAMES.webhookKey),
      eventSecretKeys: yield* secretValue(MONITORING_SECRET_NAMES.eventSecretKeys),
    }),
    resendText,
  );
  if (Result.isFailure(secrets)) {
    yield* Effect.logError("Monitoring secrets are not valid; monitoring writes answer 503").pipe(
      Effect.annotateLogs({ secret: secrets.failure.message }),
    );
  }
  const baseUrl = yield* Config.String("PUBLIC_BASE_URL").pipe(
    Config.withDefault(DEFAULT_BASE_URL),
    Effect.orElseSucceed(() => DEFAULT_BASE_URL),
  );
  const allowHttpWebhooks = yield* testFlag("MONITORING_ALLOW_HTTP_WEBHOOKS").pipe(Effect.orDie);
  return {
    secrets,
    baseUrl: Str.replace(/\/+$/u, "")(baseUrl),
    allowHttpWebhooks,
    resendApiKey: Option.map(
      Option.filter(resendText, (text) => RESEND_KEY.test(text)),
      Redacted.make,
    ),
  };
});
