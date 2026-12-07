/**
 * The request identifier of `Plug.RequestId`: an incoming `x-request-id`
 * of 20 to 200 bytes stays, otherwise the Worker makes a new one. The
 * response carries it in `x-request-id`.
 */
import * as Effect from "effect/Effect";
import * as Encoding from "effect/encoding/Base64Url";
import * as Random from "effect/Random";

export const REQUEST_ID_HEADER = "x-request-id";

const isValid = (value: string): boolean => {
  const size = new TextEncoder().encode(value).length;
  return size >= 20 && size <= 200;
};

/** 15 random bytes in base64url: 20 characters, as the identifiers of Plug. */
const newRequestId: Effect.Effect<string> = Effect.map(
  Effect.forEach(Array.from({ length: 15 }), () => Random.nextIntBetween(0, 256)),
  (bytes) => Encoding.encode(Uint8Array.from(bytes)),
);

export const requestId = (incoming: string | undefined): Effect.Effect<string> =>
  incoming !== undefined && isValid(incoming) ? Effect.succeed(incoming) : newRequestId;
