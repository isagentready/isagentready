/**
 * Loads a JSON fixture of the test folder with a schema. A test file awaits
 * it at the top, so it can declare one test for each case.
 */
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { fileURLToPath } from "node:url";

export const loadFixture = <A, I>(
  relativePath: string,
  schema: Schema.Codec<A, I, never, never>,
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const text = yield* fs.readFileString(
        fileURLToPath(new URL(`../${relativePath}`, import.meta.url)),
      );
      return yield* Schema.decodeEffect(Schema.fromJsonString(schema))(text);
    }).pipe(Effect.provide(NodeFileSystem.layer)),
  );

export const fromBase64 = (text: string): Uint8Array =>
  Uint8Array.from(Buffer.from(text, "base64"));
export const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
