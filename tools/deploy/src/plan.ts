/**
 * The decisions of `stack-deploy` (`main.ts`). The functions read no file and start no
 * process, so the tests give them each case.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { flagsOf } from "./arguments.ts";

/** The default project of this repository in Fallow Cloud. Override with `FALLOW_PROJECT_ID`. */
const FALLOW_PROJECT_ID = "isagentready/isagentready";

/** Resolves the Fallow Cloud project identifier from the environment, falling back to `FALLOW_PROJECT_ID`. */
export const resolveFallowProjectId = (variables: NodeJS.ProcessEnv): string => {
  const configured = Str.trim(variables["FALLOW_PROJECT_ID"] ?? "");
  return configured === "" ? FALLOW_PROJECT_ID : configured;
};

const DEFAULT_ENDPOINT = "https://api.fallow.cloud";
const FULL_KEY_PREFIX = "fallow_live_k1_";
const PUBLISHABLE_KEY_PREFIX = "fallow_pub_k1_";
const INGEST_KEY_PREFIXES = [PUBLISHABLE_KEY_PREFIX, "fallow_srv_k1_"] as const;

const isIngestKey = (key: string): boolean =>
  Arr.some(INGEST_KEY_PREFIXES, (prefix) => Str.startsWith(prefix)(key));

/**
 * A deploy that cannot start. The message names variables, never their values. `exitCode` is the
 * code of a command that ended with another code than 0 (`run.ts`).
 */
export class DeployError extends Schema.TaggedError<DeployError>()(
  "@isagentready/deploy-tool/DeployError",
  { message: Schema.String, exitCode: Schema.optional(Schema.Int) },
) {}

/**
 * The exit code of `stack-deploy` when the deploy and the check after it passed, but a Fallow
 * Cloud step (inventory upload or registration) failed. The value is
 * `EX_TEMPFAIL` of `sysexits.h`: a new deploy can send the Fallow Cloud steps again. Exit code 1
 * stays the code of a deploy or a check that failed.
 */
export const DEPLOYED_WITH_COVERAGE_FAILURE = 75;

/** The deploy and the check passed, and one or more Fallow Cloud steps failed. */
export class CoverageStepError extends Schema.TaggedError<CoverageStepError>()(
  "@isagentready/deploy-tool/CoverageStepError",
  { message: Schema.String },
) {}

/**
 * A deploy without coverage, or a deploy that sends coverage to Fallow Cloud. Only the second
 * uploads the inventory and registers the deployment, with the full key.
 */
export type DeployPlan =
  | { readonly _tag: "WithoutCoverage" }
  | {
      readonly _tag: "WithCoverage";
      readonly apiKey: Redacted.Redacted<string>;
      readonly endpoint: string;
      readonly browserCoverage: boolean;
    };

type Variables = NodeJS.ProcessEnv;

const value = (variables: Variables, name: string): string => variables[name] ?? "";

const isBrowserCoverageOptedIn = (variables: Variables): boolean => {
  const flag = value(variables, "FALLOW_BROWSER_COVERAGE");
  return flag === "1" || flag === "true";
};

/**
 * The plan from the environment of `varlock run`.
 *
 * - Without `FALLOW_INGEST_KEY` and `FALLOW_API_KEY`, the deploy sends no coverage.
 * - With one of the two, both must be present with the correct prefix: the containers get only
 *   the ingest-only key, and the full key stays in this process.
 * - Browser coverage, browser inventory entries, and client source-map uploads stay off unless
 *   `FALLOW_BROWSER_COVERAGE` is `true` or `1` alongside a valid publishable key.
 */
export const deployPlan = (variables: Variables): Effect.Effect<DeployPlan, DeployError> => {
  const apiKey = value(variables, "FALLOW_API_KEY");
  const ingestKey = value(variables, "FALLOW_INGEST_KEY");
  const browserIngestKey = value(variables, "FALLOW_BROWSER_INGEST_KEY");
  const browserOptIn = isBrowserCoverageOptedIn(variables);
  if (apiKey === "" && ingestKey === "" && browserIngestKey === "" && !browserOptIn) {
    return Effect.succeed({ _tag: "WithoutCoverage" });
  }
  if (!Str.startsWith(FULL_KEY_PREFIX)(apiKey)) {
    return Effect.fail(
      new DeployError({
        message: `FALLOW_API_KEY must be a full key (prefix ${FULL_KEY_PREFIX}) when FALLOW_INGEST_KEY, FALLOW_BROWSER_INGEST_KEY, or FALLOW_BROWSER_COVERAGE is set.`,
      }),
    );
  }
  if (!isIngestKey(ingestKey)) {
    return Effect.fail(
      new DeployError({
        message: `FALLOW_INGEST_KEY must be an ingest key (prefix ${Arr.join(INGEST_KEY_PREFIXES, " or ")}) when FALLOW_API_KEY is set.`,
      }),
    );
  }
  if (browserIngestKey !== "" && !Str.startsWith(PUBLISHABLE_KEY_PREFIX)(browserIngestKey)) {
    return Effect.fail(
      new DeployError({
        message: `FALLOW_BROWSER_INGEST_KEY must be a publishable key (prefix ${PUBLISHABLE_KEY_PREFIX}).`,
      }),
    );
  }
  if (browserOptIn && browserIngestKey === "") {
    return Effect.fail(
      new DeployError({
        message: `FALLOW_BROWSER_INGEST_KEY must be a publishable key (prefix ${PUBLISHABLE_KEY_PREFIX}) when FALLOW_BROWSER_COVERAGE is enabled.`,
      }),
    );
  }
  const endpoint = value(variables, "FALLOW_API_URL");
  return Effect.succeed({
    _tag: "WithCoverage",
    apiKey: Redacted.make(apiKey),
    endpoint: endpoint === "" ? DEFAULT_ENDPOINT : endpoint,
    browserCoverage: browserOptIn && browserIngestKey !== "",
  });
};

/**
 * Accepts the output of `git status --porcelain` only when it is empty. The inventory, the
 * deployed code and the beacon name one commit, so the tree must be that commit. The refusal
 * does not print the status: the status names each new file, also an alternate config of
 * `--config` (issue #198).
 */
export const requireCleanTree = (status: string): Effect.Effect<void, DeployError> =>
  Str.isEmpty(Str.trim(status))
    ? Effect.void
    : Effect.fail(
        new DeployError({
          message:
            "A deploy with coverage needs a clean tree. Run git status to see each change, commit or remove it, then deploy again.",
        }),
      );

/** Accepts the output of `git rev-parse HEAD` only when it is a full commit SHA. */
export const commitSha = (output: string): Effect.Effect<string, DeployError> => {
  const sha = Str.trim(output);
  return /^[0-9a-f]{40}$/.test(sha)
    ? Effect.succeed(sha)
    : Effect.fail(new DeployError({ message: "git rev-parse HEAD gave no full commit SHA." }));
};

/** The `alchemy deploy` flags that deploy nothing: `--dry-run` only prints the plan. */
const NO_DEPLOY_FLAGS = ["--dry-run", "--help", "-h"];

/**
 * Whether the arguments deploy nothing. Then the script uploads no inventory and registers no
 * deployment, because Fallow Cloud would expect coverage of a SHA that does not run. Only the
 * flags before `--` count: Alchemy reads a later `--dry-run` as the config path.
 */
export const deploysNothing = (args: ReadonlyArray<string>): boolean =>
  Arr.some(flagsOf(args), (arg) => Arr.contains(NO_DEPLOY_FLAGS, arg));

/**
 * The environment changes for `alchemy deploy`. The runners get the SHA. The deploy gets no full
 * key: `varlock run` also gives the child `__VARLOCK_ENV`, a copy of every resolved value with
 * the full key, so the script removes that copy too. No code of this repository reads it.
 */
export const alchemyEnv = (sha: string): Record<string, string | undefined> => ({
  FALLOW_COMMIT_SHA: sha,
  FALLOW_API_KEY: undefined,
  __VARLOCK_ENV: undefined,
  _VARLOCK_ENV_KEY: undefined,
});

/**
 * The arguments of `fallow coverage upload-inventory` for one deploy. The globs of `excludes`
 * (`inventory.ts`) limit the uploaded functions, caller edges, and routes to the files of the
 * runner and API Worker bundles, the only code that sends coverage. `--with-callers` adds caller
 * edges and route links for Fallow Cloud blast-radius analysis.
 */
export const inventoryArgs = (
  projectId: string,
  sha: string,
  excludes: ReadonlyArray<string>,
): ReadonlyArray<string> => [
  "coverage",
  "upload-inventory",
  "--with-callers",
  `--project-id=${projectId}`,
  `--git-sha=${sha}`,
  ...Arr.map(excludes, (glob) => `--exclude-paths=${glob}`),
];

/**
 * The exit codes that Fallow 3.56.0 documents for `fallow coverage upload-inventory`. Fallow
 * retries pre-server failures (DNS, connect, connect timeout, HTTP 429, and HTTP 503) up to
 * 3 attempts total. After code 7, the server can still have read the upload before the
 * connection closed.
 */
const UPLOAD_EXIT_CODES: Readonly<Record<number, string>> = {
  7: "network error; Fallow Cloud can still have the inventory",
  10: "validation error",
  11: "payload too large",
  12: "authentication rejected",
  13: "server error",
};

const uploadFailureDetail = (cause: {
  readonly message: string;
  readonly exitCode?: number | undefined;
}): string => {
  const meaning = cause.exitCode === undefined ? undefined : UPLOAD_EXIT_CODES[cause.exitCode];
  return meaning === undefined
    ? cause.message
    : `${Str.replace(/\.$/, "")(cause.message)} (${meaning}).`;
};

/**
 * The message of a failed inventory upload. It does not claim that Fallow Cloud has no inventory:
 * after a network error, the server can have it. A documented fallow exit code gets its meaning.
 */
export const inventoryFailureMessage = (
  sha: string,
  cause: { readonly message: string; readonly exitCode?: number | undefined },
): string =>
  `The inventory upload of ${sha} did not complete: ${uploadFailureDetail(cause)} The deploy continues. Upload the inventory again with a new deploy.`;

/**
 * The fixed text of a platform error. The message of a platform error holds the command line of
 * a process that did not start, with each argument (public issue #186). The module and the
 * method are names in the code.
 */
export const platformFailureText = (error: PlatformError.PlatformError): string =>
  `${error.reason.module}.${error.reason.method} failed (${error.reason._tag}). The entry does not print the details, because they can hold an argument.`;

/** The deploy error of a failed inventory upload. A platform error gives only fixed text. */
export const inventoryFailure = (
  sha: string,
  error: DeployError | PlatformError.PlatformError,
): DeployError =>
  new DeployError({
    message: inventoryFailureMessage(
      sha,
      error._tag === "PlatformError"
        ? { message: platformFailureText(error) }
        : { message: error.message, exitCode: error.exitCode },
    ),
  });

/** The arguments of `fallow coverage upload-source-maps` for the web client bundle. */
export const sourceMapsArgs = (
  projectId: string,
  sha: string,
  endpoint: string = DEFAULT_ENDPOINT,
  dir: string = "apps/web/dist/client",
): ReadonlyArray<string> => [
  "coverage",
  "upload-source-maps",
  `--dir=${dir}`,
  `--repo=${projectId}`,
  `--git-sha=${sha}`,
  `--endpoint=${endpoint}`,
];

/** The message of a failed client source-map upload. */
const sourceMapsFailureMessage = (
  sha: string,
  cause: { readonly message: string; readonly exitCode?: number | undefined },
): string =>
  `The client source-map upload of ${sha} did not complete: ${uploadFailureDetail(cause)} Upload the source maps again with a new deploy.`;

/** The deploy error of a failed client source-map upload. */
export const sourceMapsFailure = (
  sha: string,
  error: DeployError | PlatformError.PlatformError,
): DeployError =>
  new DeployError({
    message: sourceMapsFailureMessage(
      sha,
      error._tag === "PlatformError"
        ? { message: platformFailureText(error) }
        : { message: error.message, exitCode: error.exitCode },
    ),
  });

/** Repository-relative path where compact browser coverage writes its build-time manifest. */
export const BROWSER_COVERAGE_MANIFEST_PATH = ".fallow/coverage-manifest.json";

const MANIFEST_HTTP_STATUS = /^Failed to upload coverage manifest \(([1-5]\d{2})\b/;
const SAFE_NODE_ERROR_CODE = /^[A-Z][A-Z0-9_]{1,31}$/;

const safeNodeErrorCode = (cause: unknown): string | null => {
  const code = typeof cause === "object" && cause !== null ? Reflect.get(cause, "code") : null;
  return typeof code === "string" && SAFE_NODE_ERROR_CODE.test(code) ? code : null;
};

const safeUploadErrorReason = (cause: Error): string | null => {
  const status = MANIFEST_HTTP_STATUS.exec(cause.message)?.[1];
  if (status !== undefined) {
    return `status ${status}`;
  }
  return cause.name === "TimeoutError" || cause.name === "AbortError" ? cause.name : null;
};

const coverageManifestFailureReason = (cause: unknown): string | null =>
  safeNodeErrorCode(cause) ?? (cause instanceof Error ? safeUploadErrorReason(cause) : null);

/**
 * The deploy error of a failed browser coverage manifest upload. Never copies `cause.message`
 * verbatim, because upstream error text can echo credentials or unbounded server response bodies.
 */
export const coverageManifestFailure = (sha: string, cause: unknown): DeployError => {
  const reason = coverageManifestFailureReason(cause);
  const suffix = reason === null ? "" : ` (${reason})`;
  return new DeployError({
    message: `The browser coverage manifest upload of ${sha} did not complete${suffix}. Upload the coverage manifest again with a new deploy.`,
  });
};

/** The arguments of `fallow coverage upload-static-findings` for the deployed SHA. */
export const staticFindingsArgs = (projectId: string, sha: string): ReadonlyArray<string> => [
  "coverage",
  "upload-static-findings",
  `--project-id=${projectId}`,
  `--git-sha=${sha}`,
];

/** The message of a failed static-findings upload. */
const staticFindingsFailureMessage = (
  sha: string,
  cause: { readonly message: string; readonly exitCode?: number | undefined },
): string =>
  `The static findings upload of ${sha} did not complete: ${uploadFailureDetail(cause)} The deploy continues. Upload the static findings again with a new deploy.`;

/** The deploy error of a failed static-findings upload. */
export const staticFindingsFailure = (
  sha: string,
  error: DeployError | PlatformError.PlatformError,
): DeployError =>
  new DeployError({
    message: staticFindingsFailureMessage(
      sha,
      error._tag === "PlatformError"
        ? { message: platformFailureText(error) }
        : { message: error.message, exitCode: error.exitCode },
    ),
  });

/** The command that waits until Fallow Cloud reports each setup step of this SHA as done. */
export const waitCommand = (sha: string, projectId: string = FALLOW_PROJECT_ID): string =>
  `pnpm exec fallow coverage setup --cloud --wait --json --project-id=${projectId} --git-sha=${sha}`;
