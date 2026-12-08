/**
 * The Developer Certificate of Origin check. Each commit of a pull request
 * must carry a `Signed-off-by: Name <email>` trailer whose e-mail address is
 * the author address of the commit. The workflow passes the output of
 * `git log --no-merges --format=%H%x1f%ae%x1f%(trailers:key=Signed-off-by)%x1e <base>..HEAD`.
 * Git parses the trailers, so a sign-off line inside the message text does not
 * count. Merge commits are not checked.
 */
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Str from "effect/String";

/** Separates the fields of one commit in the log output (`%x1f`). */
export const FIELD_SEPARATOR = "\u001f";
/** Separates two commits in the log output (`%x1e`). */
export const RECORD_SEPARATOR = "\u001e";

const SIGN_OFF = /^Signed-off-by:\s+.+?\s+<([^<>\s]+)>\s*$/gimu;

interface LogCommit {
  readonly sha: string;
  readonly authorEmail: string;
  readonly message: string;
}

type DcoResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly missing: ReadonlyArray<string> };

/** The e-mail addresses of the sign-off trailers of one message, in lower case. */
const signOffEmails = (message: string): ReadonlyArray<string> =>
  Arr.map(Array.from(Str.matchAll(message, SIGN_OFF)), (match) => Str.toLowerCase(match[1] ?? ""));

/** Returns the commits that lack a sign-off by their author. */
export const checkDco = (commits: ReadonlyArray<LogCommit>): DcoResult => {
  const missing = Arr.filterMap(commits, (commit) =>
    Arr.contains(signOffEmails(commit.message), Str.toLowerCase(commit.authorEmail))
      ? Result.failVoid
      : Result.succeed(commit.sha),
  );
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
};

/** Parses the log output of `--format=%H%x1f%ae%x1f%B%x1e`. */
export const parseLog = (output: string): ReadonlyArray<LogCommit> =>
  Arr.filterMap(Str.split(RECORD_SEPARATOR)(output), (raw) => {
    const record = Str.replace(/^\n+/u, "")(raw);
    if (record.length === 0) {
      return Result.failVoid;
    }
    const [sha, authorEmail = "", ...rest] = Str.split(FIELD_SEPARATOR)(record);
    return Result.succeed({ sha, authorEmail, message: Arr.join(rest, FIELD_SEPARATOR) });
  });
