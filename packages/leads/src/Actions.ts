import { Leads } from "@isagentready/db/Leads";
import type { QueryError } from "@isagentready/db/Errors";
import type { ReportRequestRow } from "@isagentready/db/Rows";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { LeadLinks } from "./Links.ts";

export class LeadLinkRefused extends Schema.TaggedError<LeadLinkRefused>()(
  "@isagentready/leads/LeadLinkRefused",
  { reason: Schema.Literals(["expired", "invalid"]) },
) {}

export const verifyReportRequest = (
  token: unknown,
): Effect.Effect<ReportRequestRow, LeadLinkRefused | QueryError, Leads | LeadLinks> =>
  Effect.gen(function* () {
    const claims = yield* (yield* LeadLinks).check("verify", token);
    if (typeof claims === "string" || claims.purpose !== "verify")
      return yield* new LeadLinkRefused({ reason: claims === "expired" ? "expired" : "invalid" });
    const request = yield* (yield* Leads).verifyRequest(claims.leadId, claims.requestId);
    if (Option.isNone(request)) return yield* new LeadLinkRefused({ reason: "invalid" });
    return request.value;
  });

export const unsubscribe = (
  token: unknown,
): Effect.Effect<void, LeadLinkRefused | QueryError, Leads | LeadLinks> =>
  Effect.gen(function* () {
    const claims = yield* (yield* LeadLinks).check("unsubscribe", token);
    if (typeof claims === "string" || claims.purpose !== "unsubscribe")
      return yield* new LeadLinkRefused({ reason: "invalid" });
    if (Option.isNone(yield* (yield* Leads).unsubscribe(claims.leadId)))
      return yield* new LeadLinkRefused({ reason: "invalid" });
  });

/** A Phoenix lead-only link can confirm an address during the cutover. */
export const verifyLegacyEmail = (
  token: unknown,
): Effect.Effect<void, LeadLinkRefused | QueryError, Leads | LeadLinks> =>
  Effect.gen(function* () {
    const claims = yield* (yield* LeadLinks).check("verify", token);
    if (typeof claims === "string" || claims.purpose !== "email")
      return yield* new LeadLinkRefused({ reason: claims === "expired" ? "expired" : "invalid" });
    if (Option.isNone(yield* (yield* Leads).markVerified(claims.leadId)))
      return yield* new LeadLinkRefused({ reason: "invalid" });
  });
