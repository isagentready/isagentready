import * as Str from "effect/String";
import * as Option from "effect/Option";
import * as Arr from "effect/Array";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import type { DigestKeyRing } from "@isagentready/db/AccessDigests";
import { makePhoenixVerifier, UNSUBSCRIBE_AGE_MS } from "./PhoenixUnsubscribe.ts";

type Claims =
  | { readonly purpose: "verify"; readonly leadId: string; readonly requestId: string }
  | { readonly purpose: "unsubscribe"; readonly leadId: string };

type Verdict =
  | Claims
  | { readonly purpose: "email"; readonly leadId: string }
  | "invalid"
  | "expired";
interface Links {
  readonly issue: (claims: Claims) => Effect.Effect<string>;
  readonly check: (purpose: Claims["purpose"], token: unknown) => Effect.Effect<Verdict>;
}

const isUuid = Schema.is(Schema.String.check(Schema.isUUID()));
const ttl = { verify: 86_400_000, unsubscribe: UNSUBSCRIBE_AGE_MS };
const tagInput = (body: string): string => `isagentready:lead-link:${body}`;

const keyFor = (secret: Uint8Array, usage: "verify" | "sign"): Effect.Effect<CryptoKey> =>
  Effect.promise(() =>
    crypto.subtle.importKey(
      "raw",
      new Uint8Array(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      [usage],
    ),
  );

const encodeBody = (body: string): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(tagInput(body));

const signedTag = (secret: Uint8Array, body: string): Effect.Effect<string> =>
  Effect.gen(function* () {
    const key = yield* keyFor(secret, "sign");
    const tag = yield* Effect.promise(() => crypto.subtle.sign("HMAC", key, encodeBody(body)));
    return Base64Url.encode(new Uint8Array(tag));
  });

const linkFields = Schema.Tuple([
  Schema.Literal("l1"),
  Schema.String,
  Schema.Literals(["unsubscribe", "verify"]),
  Schema.String.check(Schema.isUUID()),
  Schema.String,
  Schema.String.check(Schema.isPattern(/^\d{1,15}$/u)),
  Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{43}$/u)),
]);

const readClaims = (kind: Claims["purpose"], id: string, request: string): Claims | null => {
  if (kind === "verify")
    return isUuid(request) ? { purpose: kind, leadId: id, requestId: request } : null;
  return request === "-" ? { purpose: kind, leadId: id } : null;
};

const verifyTag = (secret: Uint8Array, token: string, tag: string): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const mac = Base64Url.decode(tag);
    if (Result.isFailure(mac) || Base64Url.encode(mac.success) !== tag) return false;
    const imported = yield* keyFor(secret, "verify");
    return yield* Effect.promise(() =>
      crypto.subtle.verify(
        "HMAC",
        imported,
        new Uint8Array(mac.success),
        encodeBody(Str.slice(0, -44)(token)),
      ),
    );
  });

const readLink = (
  keys: DigestKeyRing,
  purpose: Claims["purpose"],
  token: string,
  now: number,
): Effect.Effect<Verdict> =>
  Effect.gen(function* () {
    const fields = Schema.decodeUnknownOption(linkFields)(Str.split(".")(token));
    if (Option.isNone(fields)) return "invalid";
    const [, kid, kind, id, request, time, tag] = fields.value;
    if (kind !== purpose || Number(time) > now) return "invalid";
    const claims = readClaims(kind, id, request);
    const key = Option.getOrNull(Arr.findFirst(keys.keys, (entry) => entry.id === kid));
    if (claims === null || key === null) return "invalid";
    const valid = yield* verifyTag(key.secret, token, tag);
    if (!valid) return "invalid";
    return now - Number(time) > ttl[kind] ? "expired" : claims;
  });

export class LeadLinks extends Context.Service<LeadLinks, Links>()(
  "@isagentready/leads/LeadLinks",
) {
  static readonly layer = (
    keys: DigestKeyRing,
    legacySecret: Redacted.Redacted<string>,
  ): Layer.Layer<LeadLinks> =>
    Layer.effect(
      LeadLinks,
      Effect.gen(function* () {
        const legacy = yield* makePhoenixVerifier(legacySecret);
        return {
          issue: (claims) =>
            Effect.gen(function* () {
              const key = Arr.headNonEmpty(keys.keys);
              const now = yield* Clock.currentTimeMillis;
              const body = Arr.join(
                [
                  "l1",
                  key.id,
                  claims.purpose,
                  claims.leadId,
                  claims.purpose === "verify" ? claims.requestId : "-",
                  String(now),
                ],
                ".",
              );
              return `${body}.${yield* signedTag(key.secret, body)}`;
            }),
          check: (purpose, token) =>
            Effect.gen(function* () {
              if (typeof token !== "string" || token.length > 256) return "invalid";
              const now = yield* Clock.currentTimeMillis;
              if (Str.startsWith("l1.")(token)) return yield* readLink(keys, purpose, token, now);
              const proof = yield* legacy(purpose, token, now);
              if (proof === null) return "invalid";
              if (proof === "expired") return "expired";
              if (purpose === "unsubscribe") return { purpose, leadId: proof.leadId } as const;
              return proof.requestId === null
                ? ({ purpose: "email", leadId: proof.leadId } as const)
                : ({ purpose, leadId: proof.leadId, requestId: proof.requestId } as const);
            }),
        };
      }),
    );
}
