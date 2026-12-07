/**
 * The links of the monitoring e-mails. Port of `MonitoringAccessController`
 * (`confirm/2`, `legacy_create/2`) and `MonitoringEmailController`.
 *
 * Each link is single use: a consumed access link, a confirmed channel and
 * a used recovery link do not work again. Every failure is `Invalid`, the
 * same for a token that never existed.
 */
import type { QueryError } from "@isagentready/db/Errors";
import {
  consumeRequest,
  deliverSecurityNotice,
  requestLegacyMigration,
} from "@isagentready/monitoring/Access";
import { confirmRecovery, verifyEmailChannel } from "@isagentready/monitoring/Channels";
import { authorizeManagementToken } from "@isagentready/monitoring/Sites";
import type { LegacyAnswer, LinkAnswer } from "@isagentready/monitoring-page/model";
import * as Effect from "effect/Effect";
import { type ActionServices, Background, deliverAccessEmailLater } from "./actions.ts";

const invalid: LinkAnswer = { _tag: "Invalid" };

/** Consumes an access link. Port of `MonitoringAccessController.confirm/2`. */
export const consumeAccessLink = (input: {
  readonly token: string;
  readonly locale: "en" | "nl";
}): Effect.Effect<LinkAnswer, QueryError, ActionServices> =>
  Effect.gen(function* () {
    const consumed = yield* Effect.result(consumeRequest(input));
    if (consumed._tag === "Failure") {
      return consumed.failure._tag === "@isagentready/monitoring/AccessDenied"
        ? invalid
        : yield* consumed.failure;
    }
    const { sessionToken, destination, locale, securityNotice } = consumed.success;
    if (securityNotice !== null) {
      const background = yield* Background;
      const services = yield* Effect.context<ActionServices>();
      yield* background.run(
        deliverSecurityNotice(securityNotice).pipe(Effect.provideContext(services)),
      );
    }
    return {
      _tag: "Opened",
      token: sessionToken,
      redirect:
        destination.kind === "site"
          ? `/${locale}/monitoring/${destination.id}`
          : `/${locale}/monitoring`,
    };
  });

/** Confirms an e-mail channel. Port of `MonitoringEmailController.verify_email/2`. */
export const confirmEmailChannel = (
  token: string,
): Effect.Effect<LinkAnswer, QueryError, ActionServices> =>
  verifyEmailChannel(token).pipe(
    Effect.as<LinkAnswer>({ _tag: "Verified" }),
    Effect.catchTag("@isagentready/monitoring/AccessDenied", () => Effect.succeed(invalid)),
  );

/** Uses a recovery link. Port of `MonitoringEmailController.confirm_recovery/2`. */
export const useRecoveryLink = (
  token: string,
): Effect.Effect<LinkAnswer, QueryError, ActionServices> =>
  confirmRecovery(token).pipe(
    Effect.map((result): LinkAnswer => ({
      _tag: "Recovered",
      managementToken: result.managementToken,
    })),
    Effect.catchTag("@isagentready/monitoring/AccessDenied", () => Effect.succeed(invalid)),
  );

/**
 * Moves a management-token holder to e-mail access. Port of
 * `MonitoringAccessController.legacy_create/2`: a valid e-mail address gets
 * the same answer for a wrong token, an unknown site and a rate limit.
 */
export const migrateLegacyAccess = (input: {
  readonly siteId: string;
  readonly managementToken: string;
  readonly email: string;
  readonly locale: "en" | "nl";
  readonly ip: string;
}): Effect.Effect<LegacyAnswer, QueryError, ActionServices> =>
  Effect.gen(function* () {
    const authorized = yield* authorizeManagementToken({
      siteId: input.siteId,
      token: input.managementToken,
      requirement: "any",
    }).pipe(Effect.catchTag("@isagentready/monitoring/NotFound", () => Effect.succeed(null)));
    const result = yield* Effect.result(
      requestLegacyMigration({
        authorized,
        email: input.email,
        locale: input.locale,
        ip: input.ip,
      }),
    );
    if (result._tag === "Success") {
      yield* deliverAccessEmailLater(result.success.issuance);
      return { _tag: "Accepted" };
    }
    switch (result.failure._tag) {
      case "@isagentready/monitoring/InvalidInput":
        return { _tag: "InvalidEmail" };
      case "@isagentready/monitoring/RateLimited":
        return { _tag: "Accepted" };
      default:
        return yield* result.failure;
    }
  });
