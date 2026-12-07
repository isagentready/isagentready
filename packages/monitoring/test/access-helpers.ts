/**
 * The shared steps of the access tests: a setup link, its session, and a
 * verified site with a site session.
 */
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import {
  type ConsumedLink,
  consumeRequest,
  deliverAccessEmail,
  requestSetup,
  selectProofMethod,
} from "../src/Access.ts";
import { verifyPendingSetup } from "../src/OwnershipChecks.ts";
import { tokenDigest } from "../src/Tokens.ts";
import { flowLayer, Harness } from "./support.ts";

/** The services of the test layer. */
type Flow = Layer.Success<typeof flowLayer>;

export const tag = (error: { readonly _tag: string }): string =>
  Str.replace("@isagentready/monitoring/", "")(error._tag);

export const lastLink = Effect.gen(function* () {
  const mail = yield* Ref.get((yield* Harness).mail);
  const text = mail.at(-1)?.text ?? "";
  return decodeURIComponent(Str.replaceAll("+", " ")(/[?#]token=([^\s]+)/.exec(text)?.[1] ?? ""));
});

/** Requests a setup link, sends it and consumes it: the session of the setup. */
export const setupSession = (
  domain: string,
  email = "Owner@Example.com",
): Effect.Effect<ConsumedLink, unknown, Flow> =>
  Effect.gen(function* () {
    const requested = yield* requestSetup({
      url: `https://${domain}`,
      email,
      locale: "en",
      ip: "203.0.113.1",
    });
    if (requested.issuance === null) {
      return yield* Effect.die("no issuance");
    }
    expect(yield* deliverAccessEmail(requested.issuance)).toBe("sent");
    const consumed = yield* consumeRequest({ token: yield* lastLink, locale: "en" });
    return consumed;
  });

export const sessionId = (token: string): Effect.Effect<string, unknown, Flow> =>
  Effect.gen(function* () {
    const session = yield* (yield* MonitoringAccess).sessionByToken(yield* tokenDigest(token));
    return Option.getOrThrow(session).id;
  });

/** A verified site with a site session, through the file proof. */
export const verifiedBrowserSite = (
  domain: string,
  email = "Owner@Example.com",
): Effect.Effect<
  {
    readonly verified: Effect.Success<ReturnType<typeof verifyPendingSetup>>;
    readonly setupSessionId: string;
    readonly setupToken: string;
  },
  unknown,
  Flow
> =>
  Effect.gen(function* () {
    const harness = yield* Harness;
    const consumed = yield* setupSession(domain, email);
    const setupSessionId = yield* sessionId(consumed.sessionToken);
    const selected = yield* selectProofMethod({ sessionId: setupSessionId, method: "file" });
    yield* Ref.set(
      harness.replies,
      new Map([
        [
          selected.instructions.proofUrl ?? "",
          [{ status: 200, body: selected.instructions.challenge }],
        ],
      ]),
    );
    const verified = yield* verifyPendingSetup(setupSessionId);
    return { verified, setupSessionId, setupToken: consumed.sessionToken };
  });
