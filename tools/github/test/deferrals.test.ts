import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Str from "effect/String";
import {
  findDeferrals,
  findPossibleFollowUps,
  formatFailure,
  issueReferences,
} from "../src/deferrals.ts";
import { GithubCheckError } from "../src/errors.ts";
import { type IssueLookup, untrackedDeferrals } from "../src/issues.ts";

/** The deferrals that hold no issue reference at all. */
const untracked = (body: string): ReadonlyArray<string> =>
  Arr.filter(findDeferrals(body), (text) => issueReferences(text).length === 0);

describe("findDeferrals", () => {
  it("passes a description without deferrals", () => {
    expect(untracked("## What\n\nFix the parser.\n\n## Test plan\n\n- pnpm test")).toEqual([]);
    expect(untracked("")).toEqual([]);
  });

  it("finds an inline 'separate change' without an issue", () => {
    const body = "Keeps every report.\n\nThe PDF export is a separate change.";
    expect(untracked(body)).toEqual(["The PDF export is a separate change."]);
  });

  it("accepts an inline deferral with an issue reference", () => {
    for (const reference of [
      "#320",
      "isagentready/other#41",
      "https://github.com/isagentready/isagentready/issues/320",
    ]) {
      expect(untracked(`The PDF export is a separate change (${reference}).`)).toEqual([]);
    }
  });

  it("needs an issue for each item under 'Not in this change'", () => {
    const body = Arr.join(
      [
        "## Not in this change",
        "",
        "- The Dutch text (#321).",
        "- The badge colors.",
        "",
        "## Test plan",
        "",
        "- A line without a link here is fine.",
      ],
      "\n",
    );
    expect(untracked(body)).toEqual(["- The badge colors."]);
  });

  it("counts a wrapped list item as one deferral", () => {
    expect(untracked("## Follow-ups\n\n- The report export\n  stays open (#322).")).toEqual([]);
  });

  it("needs no issue under a 'Possible follow-ups' heading", () => {
    for (const heading of [
      "## Possible follow-ups",
      "### Possible follow-up",
      "**Possible follow-ups**",
      "__Possible follow-ups:__",
    ]) {
      const body = Arr.join(
        [heading, "", "- Cache the page.", "- A badge could be a separate change."],
        "\n",
      );
      expect(untracked(body)).toEqual([]);
    }
  });

  it("ends a 'Possible follow-ups' section at the same or a higher heading", () => {
    const item = "- Add the Dutch text.";
    const body = Arr.join(
      [
        "## Possible follow-ups",
        "",
        "### Scanner",
        "",
        "- Cache the page.",
        "",
        "## Not in this change",
        "",
        item,
      ],
      "\n",
    );
    expect(untracked(body)).toEqual([item]);
    expect(
      untracked("## Possible follow-ups\n\n- An idea.\n\n## Notes\n\nThat is a separate change."),
    ).toEqual(["That is a separate change."]);
  });

  it("keeps a deferral heading inside or around an exempt section", () => {
    const item = "- Fix the crash in the scanner.";
    for (const body of [
      `## Possible follow-ups\n\n### Not in this change\n\n${item}`,
      `## Possible follow-ups\n\n### Follow-ups\n\n${item}`,
      `# Possible follow-ups\n\n- An idea.\n\n## Not in this change\n\n${item}`,
      `## Not in this change\n\n### Possible follow-ups\n\n${item}`,
    ]) {
      expect(untracked(body)).toEqual([item]);
      expect(findPossibleFollowUps(body)).not.toContain(item);
    }
    expect(
      findPossibleFollowUps(
        "# Possible follow-ups\n\n## Not in this change\n\n- A (#1).\n\n## Ideas\n\n- B.",
      ),
    ).toEqual(["- B."]);
  });

  it("reads a 'Known limits' section as ordinary prose", () => {
    for (const heading of ["## Known limits", "**Known limits**"]) {
      expect(untracked(`${heading}\n\n- Shared caches need a new design.`)).toEqual([]);
      const item = "- Shared caches are a separate change.";
      expect(untracked(`${heading}\n\n${item}`)).toEqual([item]);
    }
    expect(untracked("## Known limits outside this change\n\n- Sharing.")).not.toEqual([]);
    expect(untracked("## Possible follow-ups (not in this PR)\n\n- An idea.")).not.toEqual([]);
  });

  it("returns the items of each 'Possible follow-ups' section", () => {
    const body = Arr.join(
      [
        "## What",
        "",
        "- Fix the parser.",
        "",
        "## Possible follow-ups",
        "",
        "- Cache the page.",
        "  Small gain, large refactor.",
        "- Share the resolver (#320).",
        "",
        "```",
        "- not an item",
        "```",
        "",
        "## Test plan",
        "",
        "- pnpm test",
      ],
      "\n",
    );
    expect(findPossibleFollowUps(body)).toEqual([
      "- Cache the page. Small gain, large refactor.",
      "- Share the resolver (#320).",
    ]);
    expect(findPossibleFollowUps("## What\n\n- Fix it.")).toEqual([]);
  });

  it("does not read a back-reference or review changes as a deferral", () => {
    expect(untracked("A follow-up to #314 for redirects.")).toEqual([]);
    expect(untracked("Follow-up fixes after the review.")).toEqual([]);
    expect(untracked("## Follow-up after review\n\n- Renamed the helper.")).toEqual([]);
  });

  it("ignores template comments and code blocks", () => {
    const body = Arr.join(
      ["<!-- Out of scope items need an issue link. -->", "```", "// this is out of scope", "```"],
      "\n",
    );
    expect(untracked(body)).toEqual([]);
  });

  it("ignores the comments of the pull request template", () => {
    const template = Arr.join(
      [
        "## Not in this change",
        "",
        "<!-- Optional. List needed work that this change leaves. -->",
        "",
        "## Known limits",
        "",
        '<!-- Do not use deferral phrases such as "a separate change" or "out of scope" here. -->',
      ],
      "\n",
    );
    expect(findDeferrals(template)).toEqual([]);
  });

  it("ignores a deferral phrase in a comment that a removal joins", () => {
    expect(findDeferrals("<!<!---->-- Out of scope: the badge. -->")).toEqual([]);
    expect(findDeferrals("<!<!<!------>---->-- Out of scope: the badge. -->")).toEqual([]);
  });

  it("ignores the text after an unclosed comment", () => {
    expect(findDeferrals("Fixes the badge.\n\n<!-- Out of scope: the cache.")).toEqual([]);
    expect(findDeferrals("<!<!---->-- Out of scope: the cache.")).toEqual([]);
  });

  it("reads the text after the first end marker of nested comment markers", () => {
    expect(findDeferrals("<!-- a <!-- b --> The cache is out of scope. -->")).toEqual([
      "The cache is out of scope. -->",
    ]);
    expect(findDeferrals("<!-- a <!-- out of scope --> The badge is fixed.")).toEqual([]);
  });

  it("reads a comment start marker in code as code", () => {
    const fenced = Arr.join(["~~~html", "<!--", "~~~", "The badge is out of scope."], "\n");
    expect(findDeferrals(fenced)).toEqual(["The badge is out of scope."]);
    expect(findDeferrals("Use `<!--` to open a comment.\n\nThe badge is out of scope.")).toEqual([
      "The badge is out of scope.",
    ]);
    expect(findDeferrals("Use ``a `<!--` b`` here.\n\nThe badge is out of scope.")).toEqual([
      "The badge is out of scope.",
    ]);
  });

  it("reads a comment after an unclosed backtick", () => {
    expect(findDeferrals("A ` tick. <!-- out of scope -->\n\nThe badge is fixed.")).toEqual([]);
  });

  it("removes a comment before a fence in the comment can hide later prose", () => {
    const body = Arr.join(
      [
        "<!--",
        "~~~",
        "-->",
        "## Possible follow-ups",
        "- Update the badge.",
        "",
        "~~~",
        "code",
        "~~~",
      ],
      "\n",
    );
    expect(findPossibleFollowUps(body)).toEqual(["- Update the badge."]);
  });

  it("reads a comment start marker in an indented fence as code", () => {
    expect(findDeferrals("  ~~~html\n<!--\n  ~~~\n\nThe badge is out of scope.")).toEqual([
      "The badge is out of scope.",
    ]);
  });

  it("reads an unclosed comment start marker in a line as text", () => {
    expect(findDeferrals("Use `a ``` <!--` here.\n\nThe badge is out of scope.")).toEqual([
      "The badge is out of scope.",
    ]);
  });

  it("removes a comment between backticks", () => {
    expect(findDeferrals("Example `x.\n\n<!-- out of scope -->\n\n`y.")).toEqual([]);
    expect(findDeferrals("Use \\` here. <!-- out of scope --> Use \\` there.")).toEqual([]);
  });

  it("removes many comments", () => {
    const body = `${Str.repeat(20_000)("<!---->")}\nThe badge is out of scope.`;
    expect(findDeferrals(body)).toEqual(["The badge is out of scope."]);
  });

  it("keeps the prose around closed comments", () => {
    expect(
      findDeferrals("<!-- a --> The cache is <!-- b --> out of scope. <!-- out of scope -->"),
    ).toEqual(["The cache is  out of scope."]);
  });

  it("stops a bold deferral heading at the next heading", () => {
    for (const heading of ["**Not in this change**", "**Follow-ups:**", "__Out of scope__:"]) {
      const body = `${heading}\n\n- The badge stays open.\n\n**Validation**\n\n- Tests pass.`;
      expect(untracked(body)).toEqual(["- The badge stays open."]);
      expect(untracked(Str.replace("stays open.", "stays open (#320).")(body))).toEqual([]);
    }
  });

  it("needs tracking for work deferred to a future iteration", () => {
    for (const body of [
      "The badge is deferred to a future iteration.",
      "Array configs are deferred until the next iteration.",
    ]) {
      expect(untracked(body)).toEqual([body]);
      expect(untracked(`${body} See #320.`)).toEqual([]);
    }
    expect(untracked("This was deferred to an earlier iteration and is now fixed.")).toEqual([]);
  });

  it("needs a reference for each nested list item", () => {
    for (const indent of ["    ", "        ", "\t"]) {
      const item = "- Add support for nested inputs.";
      const body = `## Follow-ups\n\n- Parser follow-up (#320):\n${indent}${item}`;
      expect(untracked(body)).toEqual([item]);
    }
  });

  it("includes nested headings and ends at the same or a higher level", () => {
    const item = "- Add the Dutch text.";
    for (const nested of ["### Scanner", "### Out of scope\n\n### Scanner"]) {
      const body = `## Follow-ups\n\n${nested}\n\n${item}`;
      expect(untracked(body)).toEqual([item]);
      for (const next of ["## Validation", "# Validation"]) {
        expect(untracked(`${body} See #320.\n\n${next}\n\n- The checks pass.`)).toEqual([]);
      }
    }
  });

  it("needs tracking under a heading that names work this change does not do", () => {
    const item = "- The badge keeps all its colors.";
    for (const heading of [
      "## Not covered",
      "## What is not covered",
      "## Not in scope",
      "## Not yet handled",
      "## Not addressed",
      "## Remaining work",
      "## Future work",
      "## Left out",
      "## Known limit outside this change",
      "## Follow-up (not in this PR)",
      "**Not covered**",
    ]) {
      const body = `${heading}\n\n${item}\n\n## Test plan\n\n- pnpm test`;
      expect(untracked(body)).toEqual([item]);
      expect(untracked(Str.replace("colors.", "colors (#320).")(body))).toEqual([]);
    }
  });

  it("does not read ordinary headings about scope or limits as deferral sections", () => {
    for (const heading of [
      "## Covered cases",
      "## Scope",
      "## Test coverage",
      "## What is covered",
      "## Follow-ups in this PR",
      "## Remaining risk",
      "## Known limits",
      "## Notes",
      "## Deploy impact",
    ]) {
      expect(untracked(`${heading}\n\n- The badge keeps all its colors.`)).toEqual([]);
    }
  });
});

describe("issueReferences", () => {
  it("reads the repository and the number of each reference form", () => {
    expect(
      issueReferences(
        "See #12, isagentready/other#3 and https://github.com/isagentready/isagentready/issues/7.",
      ),
    ).toEqual([
      { repository: null, number: 12 },
      { repository: "isagentready/other", number: 3 },
      { repository: "isagentready/isagentready", number: 7 },
    ]);
  });
});

describe("formatFailure", () => {
  it("names each untracked deferral and the possible follow-ups heading", () => {
    const message = formatFailure(["That is a separate change."]);
    expect(message).toContain("- That is a separate change.");
    expect(message).toContain("Possible follow-ups");
  });
});

const REPOSITORY = "isagentready/isagentready";

/** A lookup with fixed answers that records each request. */
const fakeLookup = (
  answers: Readonly<Record<number, boolean | "error">>,
  requests: Array<string>,
): IssueLookup => {
  return (repository, number) => {
    requests.push(`${repository}#${number}`);
    const answer = answers[number];
    return answer === "error" || answer === undefined
      ? Effect.fail(new GithubCheckError({ message: `Could not verify #${number}.` }))
      : Effect.succeed(answer);
  };
};

describe("untrackedDeferrals", () => {
  it.effect("rejects a pull request number and accepts an issue number", () =>
    Effect.gen(function* () {
      const requests: Array<string> = [];
      const lookup = fakeLookup({ 5: false, 6: true }, requests);
      const result = yield* untrackedDeferrals(
        ["The badge is a separate change (#5).", "The export is a separate change (#6)."],
        REPOSITORY,
        lookup,
      );
      expect(result).toEqual(["The badge is a separate change (#5)."]);
    }),
  );

  it.effect("verifies a same-repository issue URL", () =>
    Effect.gen(function* () {
      const requests: Array<string> = [];
      const result = yield* untrackedDeferrals(
        [`A separate change (https://github.com/${REPOSITORY}/issues/9).`],
        REPOSITORY,
        fakeLookup({ 9: false }, requests),
      );
      expect(result).toHaveLength(1);
      expect(requests).toEqual([`${REPOSITORY}#9`]);
    }),
  );

  it.effect("accepts a reference to another repository without a request", () =>
    Effect.gen(function* () {
      const requests: Array<string> = [];
      const result = yield* untrackedDeferrals(
        ["A separate change (isagentready/other#4)."],
        REPOSITORY,
        fakeLookup({}, requests),
      );
      expect(result).toEqual([]);
      expect(requests).toEqual([]);
    }),
  );

  it.effect("asks for each issue number once", () =>
    Effect.gen(function* () {
      const requests: Array<string> = [];
      yield* untrackedDeferrals(
        ["A separate change (#7).", "Another separate change (#7)."],
        REPOSITORY,
        fakeLookup({ 7: true }, requests),
      );
      expect(requests).toEqual([`${REPOSITORY}#7`]);
    }),
  );

  it.effect("fails when a lookup fails, not when an issue is missing", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        untrackedDeferrals(["A separate change (#8)."], REPOSITORY, fakeLookup({ 8: "error" }, [])),
      );
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it.effect("passes a description without deferrals without a repository name", () =>
    Effect.gen(function* () {
      expect(yield* untrackedDeferrals([], "", fakeLookup({}, []))).toEqual([]);
    }),
  );

  it.effect("fails without a repository name", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        untrackedDeferrals(["A separate change (#8)."], "", fakeLookup({}, [])),
      );
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );
});
