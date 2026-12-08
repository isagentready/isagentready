import { describe, expect, it } from "@effect/vitest";
import { checkDco, FIELD_SEPARATOR, parseLog, RECORD_SEPARATOR } from "../src/dco.ts";

const record = (sha: string, email: string, message: string): string =>
  `${sha}${FIELD_SEPARATOR}${email}${FIELD_SEPARATOR}${message}${RECORD_SEPARATOR}`;

describe("checkDco", () => {
  it("accepts a commit with a sign-off by its author", () => {
    expect(
      checkDco([
        {
          sha: "a1",
          authorEmail: "Ada@Example.com",
          message: "fix: a thing\n\nSigned-off-by: Ada <ada@example.com>\n",
        },
      ]),
    ).toEqual({ ok: true });
  });

  it("rejects a commit without a sign-off", () => {
    expect(
      checkDco([{ sha: "b2", authorEmail: "ada@example.com", message: "fix: a thing\n" }]),
    ).toEqual({ ok: false, missing: ["b2"] });
  });

  it("rejects a sign-off by another person", () => {
    expect(
      checkDco([
        {
          sha: "c3",
          authorEmail: "ada@example.com",
          message: "fix: a thing\n\nSigned-off-by: Bob <bob@example.com>\n",
        },
      ]),
    ).toEqual({ ok: false, missing: ["c3"] });
  });

  it("accepts the author among several sign-offs", () => {
    expect(
      checkDco([
        {
          sha: "d4",
          authorEmail: "ada@example.com",
          message:
            "fix: a thing\n\nSigned-off-by: Bob <bob@example.com>\nSigned-off-by: Ada <ada@example.com>\n",
        },
      ]),
    ).toEqual({ ok: true });
  });

  it("rejects a sign-off line inside the text, not at a line start", () => {
    expect(
      checkDco([
        {
          sha: "e5",
          authorEmail: "ada@example.com",
          message: "fix: say Signed-off-by: Ada <ada@example.com> in the docs\n",
        },
      ]),
    ).toEqual({ ok: false, missing: ["e5"] });
  });
});

describe("parseLog", () => {
  it("reads each commit of the log output", () => {
    const output = `${record("a1", "ada@example.com", "fix: one\n\nSigned-off-by: Ada <ada@example.com>\n")}\n${record("b2", "bob@example.com", "feat: two\n")}\n`;
    expect(parseLog(output)).toEqual([
      {
        sha: "a1",
        authorEmail: "ada@example.com",
        message: "fix: one\n\nSigned-off-by: Ada <ada@example.com>\n",
      },
      { sha: "b2", authorEmail: "bob@example.com", message: "feat: two\n" },
    ]);
  });

  it("returns no commit for an empty log", () => {
    expect(parseLog("")).toEqual([]);
    expect(parseLog("\n")).toEqual([]);
  });
});
