/**
 * Verifies that the deferrals of a pull request description link an issue. A
 * reference to this repository must name an existing issue, not a pull
 * request. The workflow token reads only this repository, so a reference to
 * another repository is accepted on its syntax.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as Schema from "effect/Schema";
import { type IssueReference, issueReferences, isOtherRepository } from "./deferrals.ts";
import { GithubCheckError } from "./errors.ts";

const REPOSITORY_NAME = /^[\w.-]+\/[\w.-]+$/u;

const IssueRecord = Schema.Struct({
  number: Schema.Finite,
  html_url: Schema.String,
  pull_request: Schema.optional(Schema.Unknown),
});

/** Answers whether `number` is an issue of `repository`. */
export type IssueLookup<R = never> = (
  repository: string,
  number: number,
) => Effect.Effect<boolean, GithubCheckError, R>;

/** An issue lookup through the GitHub REST API. */
export const githubIssueLookup =
  (token: string | undefined): IssueLookup<HttpClient.HttpClient> =>
  (repository, number) => {
    const reference = `${repository}#${number}`;
    const failed = (reason: string): GithubCheckError =>
      new GithubCheckError({ message: `Could not verify ${reference}: ${reason}` });
    return Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const request = HttpClientRequest.get(
        `https://api.github.com/repos/${repository}/issues/${number}`,
      ).pipe(
        HttpClientRequest.acceptJson,
        token === undefined || token === "" ? (self) => self : HttpClientRequest.bearerToken(token),
      );
      const response = yield* client
        .execute(request)
        .pipe(Effect.mapError(() => failed("the request failed.")));
      if (response.status === 404) {
        return false;
      }
      if (response.status < 200 || response.status >= 300) {
        return yield* failed(`GitHub returned ${response.status}.`);
      }
      const issue = yield* response.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(IssueRecord)),
        Effect.mapError(() => failed("invalid answer.")),
      );
      // An answer for another number is a wrong answer, not a missing issue.
      if (issue.number !== number) {
        return yield* failed(`GitHub answered for issue ${issue.number}.`);
      }
      return issue.pull_request === undefined;
    }).pipe(
      // One time limit covers the request and the body.
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () => Effect.fail(failed("no full answer within 10 seconds.")),
      }),
    );
  };

/**
 * Returns the deferrals of `deferrals` that link no issue. The references of
 * one deferral are checked in order, and the first issue ends the check. So a
 * failed lookup after a valid reference does not fail the check. Each issue
 * number gets one request at most.
 */
export const untrackedDeferrals = <R>(
  deferrals: ReadonlyArray<string>,
  repository: string,
  lookup: IssueLookup<R>,
): Effect.Effect<ReadonlyArray<string>, GithubCheckError, R> =>
  Effect.gen(function* () {
    if (deferrals.length === 0) {
      return deferrals;
    }
    if (!REPOSITORY_NAME.test(repository)) {
      return yield* new GithubCheckError({
        message: "Set GITHUB_REPOSITORY to verify the issue references.",
      });
    }
    const answers = new Map<number, boolean>();
    const isIssue = (number: number): Effect.Effect<boolean, GithubCheckError, R> => {
      const known = answers.get(number);
      return known === undefined
        ? Effect.tap(lookup(repository, number), (answer) =>
            Effect.sync(() => {
              answers.set(number, answer);
            }),
          )
        : Effect.succeed(known);
    };
    const isTracked = (
      references: ReadonlyArray<IssueReference>,
    ): Effect.Effect<boolean, GithubCheckError, R> => {
      const [first, ...rest] = references;
      if (first === undefined) {
        return Effect.succeed(false);
      }
      const tracked = isOtherRepository(first, repository)
        ? Effect.succeed(true)
        : isIssue(first.number);
      return Effect.flatMap(tracked, (found) => (found ? Effect.succeed(true) : isTracked(rest)));
    };
    const tracked = yield* Effect.forEach(deferrals, (text) => isTracked(issueReferences(text)));
    return Arr.filter(deferrals, (_text, index) => tracked[index] !== true);
  });
