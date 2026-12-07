/**
 * Writes the 1Password item template of a stage, with newly generated keys:
 *
 *     STAGE_KEYS_TO_OP=1 node tools/env/src/stage-keys.ts <item title> <stage> \
 *       | op item create --vault <vault> -
 *
 * Only `tooling/secrets/generate-stage-keys.sh` runs it. The template holds
 * the secrets, so the program writes it only when that script sets
 * `STAGE_KEYS_TO_OP=1` and stdout is not a terminal. `op` reads a template
 * only from a real pipe, not from the socket pair of a Node child process,
 * so the shell makes the pipe.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { GENERATED_KEYS, refusal, stageKeys } from "./StageKeys.ts";

const Template = Schema.fromJsonString(
  Schema.Struct({
    title: Schema.String,
    category: Schema.String,
    fields: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        label: Schema.String,
        type: Schema.String,
        value: Schema.String,
      }),
    ),
  }),
);

const program = Effect.gen(function* () {
  const [title = "", stage = ""] = process.argv.slice(2);
  const handshake = yield* Config.String("STAGE_KEYS_TO_OP").pipe(Config.withDefault(""));
  const refused = refusal({ title, stage, handshake, terminal: process.stdout.isTTY === true });
  if (refused !== undefined) {
    yield* Console.error(refused);
    process.exitCode = 2;
    return;
  }
  const now = DateTime.makeUnsafe(yield* Clock.currentTimeMillis);
  const keyId = `k${Str.replaceAll("-", "")(DateTime.formatIsoDateUtc(now))}`;
  // One draw of 64 random bytes per key; each key takes the bytes that it needs.
  const secure = yield* SecureRandom.SecureRandom;
  const draws = yield* Effect.forEach(GENERATED_KEYS, () => secure.randomBytes(64));
  let next = 0;
  const keys = stageKeys({
    random: (bytes) => {
      const draw = draws[next] ?? new Uint8Array(0);
      next += 1;
      return draw.subarray(0, bytes);
    },
    keyId,
    // Production keeps the SECRET_KEY_BASE of the Phoenix application.
    withSecretKeyBase: stage !== "production",
  });
  const template = yield* Schema.encodeEffect(Template)({
    title,
    category: "SECURE_NOTE",
    fields: Arr.map(keys, ([name, value]) => ({ id: name, label: name, type: "CONCEALED", value })),
  });
  process.stdout.write(template);
});

NodeRuntime.runMain(
  program.pipe(Effect.provide(Layer.merge(NodeServices.layer, SecureRandom.layerWebCrypto))),
);
