import type { Leads } from "@isagentready/db/Leads";
import { unsubscribe, verifyLegacyEmail, verifyReportRequest } from "@isagentready/leads/Actions";
import type { LeadLinks } from "@isagentready/leads/Links";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

const statuses = {
  verified: 200,
  verified_legacy: 200,
  unsubscribed: 200,
  invalid: 400,
  expired: 400,
  enqueue_failed: 503,
  unavailable: 503,
} as const;

export type LeadAction = "verify" | "unsubscribe";

export class LeadActions extends Context.Service<
  LeadActions,
  {
    readonly submit: (
      action: LeadAction,
      token: unknown,
    ) => Effect.Effect<keyof typeof statuses, never, Leads>;
  }
>()("@isagentready/api/LeadActions") {}

export const leadActionStatus = (outcome: keyof typeof statuses): number => statuses[outcome];

type ReportStartTarget = { readonly requestId: string; readonly attempt: number };

const verify = (token: unknown, start: (target: ReportStartTarget) => Effect.Effect<boolean>) =>
  Effect.gen(function* () {
    const verification = yield* Effect.result(verifyReportRequest(token));
    if (Result.isSuccess(verification)) {
      return (yield* start({
        requestId: verification.success.id,
        attempt: verification.success.attempt,
      }))
        ? "verified"
        : "enqueue_failed";
    }
    const error = verification.failure;
    if (error._tag !== "@isagentready/leads/LeadLinkRefused") return "unavailable";
    if (error.reason === "expired") return "expired";
    return yield* verifyLegacyEmail(token).pipe(
      Effect.match({
        onSuccess: () => "verified_legacy" as const,
        onFailure: (failure) =>
          failure._tag === "@isagentready/leads/LeadLinkRefused"
            ? failure.reason
            : ("unavailable" as const),
      }),
    );
  });

export const leadActions = (
  links: Option.Option<Layer.Layer<LeadLinks>>,
  start: (target: ReportStartTarget) => Effect.Effect<boolean>,
): typeof LeadActions.Service => ({
  submit: (action, token) => {
    if (Option.isNone(links)) return Effect.succeed("unavailable");
    const result =
      action === "verify"
        ? verify(token, start)
        : unsubscribe(token).pipe(
            Effect.match({
              onSuccess: () => "unsubscribed" as const,
              onFailure: (failure) =>
                failure._tag === "@isagentready/leads/LeadLinkRefused"
                  ? ("invalid" as const)
                  : ("unavailable" as const),
            }),
          );
    return result.pipe(Effect.provide(links.value));
  },
});
