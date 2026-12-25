/**
 * Unit tests for `causeLogFields`. Verifies safe extraction of cause kind and
 * defect metadata without leaking raw error messages, e-mails, tokens, or query strings.
 */
import { describe, expect, it } from "@effect/vitest";
import { DatabaseError } from "@isagentready/db/Errors";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import { causeLogFields } from "../src/http/frame/defect.ts";

class SampleTaggedError extends Schema.TaggedError<SampleTaggedError>()(
  "@isagentready/api/SampleTaggedError",
  { detail: Schema.String },
) {}

const SENSITIVE_EMAIL = "alice.secret@example.com";
const SENSITIVE_TOKEN = "tok_live_9876543210abcdef";
const SENSITIVE_QUERY = "?token=tok_live_9876543210abcdef&email=alice.secret@example.com";

const serializeValues = (fields: Readonly<Record<string, string>>): string =>
  Arr.join(Rec.values(fields), " ");

describe("causeLogFields", () => {
  it("extracts the tag of a typed failure without its fields", () => {
    const cause = Cause.fail(
      new SampleTaggedError({ detail: `${SENSITIVE_EMAIL} ${SENSITIVE_TOKEN}` }),
    );
    const fields = causeLogFields(cause);
    expect(fields).toEqual({
      causeKind: "fail",
      defect: "@isagentready/api/SampleTaggedError",
    });
    const text = serializeValues(fields);
    expect(text).not.toContain(SENSITIVE_EMAIL);
    expect(text).not.toContain(SENSITIVE_TOKEN);
  });

  it("extracts operation and failure kind from a DatabaseError failure without its message", () => {
    const cause = Cause.fail(
      new DatabaseError({
        operation: "scans.find",
        message: `D1 DB is overloaded for ${SENSITIVE_EMAIL} bearer=${SENSITIVE_TOKEN}${SENSITIVE_QUERY}`,
      }),
    );
    const fields = causeLogFields(cause);
    expect(fields).toEqual({
      causeKind: "fail",
      defect: "@isagentready/db/DatabaseError",
      operation: "scans.find",
      failure: "overloaded",
    });
    const text = serializeValues(fields);
    expect(text).not.toContain(SENSITIVE_EMAIL);
    expect(text).not.toContain(SENSITIVE_TOKEN);
    expect(text).not.toContain(SENSITIVE_QUERY);
  });

  it("extracts the tag of a tagged defect", () => {
    const cause = Cause.die(new SampleTaggedError({ detail: SENSITIVE_TOKEN }));
    const fields = causeLogFields(cause);
    expect(fields).toEqual({
      causeKind: "die",
      defect: "@isagentready/api/SampleTaggedError",
    });
    expect(serializeValues(fields)).not.toContain(SENSITIVE_TOKEN);
  });

  it("extracts operation and failure kind from a DatabaseError defect without its message", () => {
    const cause = Cause.die(
      new DatabaseError({
        operation: "leads.insert",
        message: `UNIQUE constraint failed for ${SENSITIVE_EMAIL} token=${SENSITIVE_TOKEN}`,
      }),
    );
    const fields = causeLogFields(cause);
    expect(fields).toEqual({
      causeKind: "die",
      defect: "@isagentready/db/DatabaseError",
      operation: "leads.insert",
      failure: "other",
    });
    const text = serializeValues(fields);
    expect(text).not.toContain(SENSITIVE_EMAIL);
    expect(text).not.toContain(SENSITIVE_TOKEN);
  });

  it("extracts only the class name of a plain Error defect without its message", () => {
    const cause = Cause.die(
      new TypeError(
        `Failed to fetch https://example.com/${SENSITIVE_QUERY} for ${SENSITIVE_EMAIL}`,
      ),
    );
    const fields = causeLogFields(cause);
    expect(fields).toEqual({
      causeKind: "die",
      defect: "TypeError",
    });
    const text = serializeValues(fields);
    expect(text).not.toContain(SENSITIVE_EMAIL);
    expect(text).not.toContain(SENSITIVE_TOKEN);
    expect(text).not.toContain(SENSITIVE_QUERY);
  });

  it("reports interrupt for Cause.interrupt", () => {
    expect(causeLogFields(Cause.interrupt(1))).toEqual({ causeKind: "interrupt" });
  });

  it("reports empty for Cause.empty", () => {
    expect(causeLogFields(Cause.empty)).toEqual({ causeKind: "empty" });
  });
});
