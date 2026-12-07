import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { makeDatabase, MAX_STATEMENT_BYTES, SCHEMA_MISMATCH_MESSAGE } from "../src/Sql.ts";
import { databaseLayer } from "./support/layers.ts";

const Count = Schema.Struct({ n: Schema.Int });

describe("the D1 limits of a statement", () => {
  it.effect("refuses SQL text over 100 000 bytes before it runs", () =>
    Effect.gen(function* () {
      const db = yield* makeDatabase;
      const { sql } = db;
      // A literal fragment keeps the parameter count at zero.
      const padding = (bytes: number) => sql.literal(`/*${Str.repeat("x", bytes)}*/`);
      const fixed = "SELECT 1 AS n ".length + 4;
      const accepted = yield* db.all(
        "test.limit",
        Count,
        sql`SELECT 1 AS n ${padding(MAX_STATEMENT_BYTES - fixed)}`,
      );
      expect(accepted).toEqual([{ n: 1 }]);
      const refused = yield* Effect.flip(
        db.batch("test.limit", [sql`SELECT 1 AS n ${padding(MAX_STATEMENT_BYTES - fixed + 1)}`]),
      );
      expect(refused).toMatchObject({
        _tag: "@isagentready/db/LimitExceeded",
        limit: "statement_bytes",
        actual: MAX_STATEMENT_BYTES + 1,
      });
    }).pipe(Effect.provide(databaseLayer)),
  );

  it.effect("refuses more than 100 bound parameters and a value over 2 MB", () =>
    Effect.gen(function* () {
      const db = yield* makeDatabase;
      const { sql } = db;
      const tooMany = yield* Effect.flip(
        db.run("test.limit", sql`SELECT 1 WHERE 1 IN ${sql.in(Arr.makeBy(101, (i) => i))}`),
      );
      expect(tooMany).toMatchObject({ limit: "bound_parameters", actual: 101 });
      const tooLarge = yield* Effect.flip(
        db.run("test.limit", sql`SELECT length(${Str.repeat("x", 2_000_001)})`),
      );
      expect(tooLarge).toMatchObject({ limit: "value_bytes", actual: 2_000_001 });
    }).pipe(Effect.provide(databaseLayer)),
  );
});

describe("the errors of a row that does not match its schema", () => {
  // A schema message prints the decoded value. An e-mail address or a digest
  // in a row must not reach an error message or a log line.
  it.effect("hold no decoded value in the message or the log form", () =>
    Effect.gen(function* () {
      const db = yield* makeDatabase;
      const secret = "owner-secret@example.com";
      const decoded = yield* Effect.flip(db.decodeOne("test.decode", Count, [{ n: secret }]));
      const encoded = yield* Effect.flip(db.json(BigInt(1)));
      for (const error of [decoded, encoded]) {
        expect(error._tag).toBe("@isagentready/db/DatabaseError");
        const forms = [error.message, String(error), Cause.pretty(Cause.fail(error))];
        for (const form of forms) {
          expect(form).not.toContain(secret);
          expect(form).not.toContain("1n");
        }
      }
      expect([decoded.message, encoded.message]).toEqual([
        SCHEMA_MISMATCH_MESSAGE,
        SCHEMA_MISMATCH_MESSAGE,
      ]);
    }).pipe(Effect.provide(databaseLayer)),
  );
});
