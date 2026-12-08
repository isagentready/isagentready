/**
 * The decisions of `pnpm stack:deploy` (`main.ts`). The functions read no file and start no
 * process, so the tests give them each case.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/** The default project of this repository in Fallow Cloud. Override with `FALLOW_PROJECT_ID`. */
const FALLOW_PROJECT_ID = "BartWaardenburg/isagentready.com";

/** Resolves the Fallow Cloud project identifier from the environment, falling back to `FALLOW_PROJECT_ID`. */
export const resolveFallowProjectId = (variables: NodeJS.ProcessEnv): string => {
  const configured = Str.trim(variables["FALLOW_PROJECT_ID"] ?? "");
  return configured === "" ? FALLOW_PROJECT_ID : configured;
};

const DEFAULT_ENDPOINT = "https://api.fallow.cloud";
const FULL_KEY_PREFIX = "fallow_live_k1_";
const INGEST_KEY_PREFIXES = ["fallow_pub_k1_", "fallow_srv_k1_"] as const;

const isIngestKey = (key: string): boolean =>
  Arr.some(INGEST_KEY_PREFIXES, (prefix) => Str.startsWith(prefix)(key));

/** A deploy that cannot start. The message names variables, never their values. */
export class DeployError extends Schema.TaggedError<DeployError>()(
  "@isagentready/deploy-tool/DeployError",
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
    };

type Variables = NodeJS.ProcessEnv;

const value = (variables: Variables, name: string): string => variables[name] ?? "";

/**
 * The plan from the environment of `varlock run`.
 *
 * - Without `FALLOW_INGEST_KEY` and `FALLOW_API_KEY`, the deploy sends no coverage.
 * - With one of the two, both must be present with the correct prefix: the containers get only
 *   the ingest-only key, and the full key stays in this process.
 */
export const deployPlan = (variables: Variables): Effect.Effect<DeployPlan, DeployError> => {
  const apiKey = value(variables, "FALLOW_API_KEY");
  const ingestKey = value(variables, "FALLOW_INGEST_KEY");
  if (apiKey === "" && ingestKey === "") {
    return Effect.succeed({ _tag: "WithoutCoverage" });
  }
  if (!Str.startsWith(FULL_KEY_PREFIX)(apiKey)) {
    return Effect.fail(
      new DeployError({
        message: `FALLOW_API_KEY must be a full key (prefix ${FULL_KEY_PREFIX}) when FALLOW_INGEST_KEY is set.`,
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
  const endpoint = value(variables, "FALLOW_API_URL");
  return Effect.succeed({
    _tag: "WithCoverage",
    apiKey: Redacted.make(apiKey),
    endpoint: endpoint === "" ? DEFAULT_ENDPOINT : endpoint,
  });
};

/**
 * Accepts the output of `git status --porcelain` only when it is empty. The inventory, the
 * deployed code and the beacon name one commit, so the tree must be that commit.
 */
export const requireCleanTree = (status: string): Effect.Effect<void, DeployError> =>
  Str.isEmpty(Str.trim(status))
    ? Effect.void
    : Effect.fail(
        new DeployError({
          message:
            "A deploy with coverage needs a clean tree: commit or remove each change, then deploy again.\n" +
            Str.trimEnd(status),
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
 * deployment, because Fallow Cloud would expect coverage of a SHA that does not run.
 */
export const deploysNothing = (args: ReadonlyArray<string>): boolean =>
  Arr.some(args, (arg) => Arr.contains(NO_DEPLOY_FLAGS, arg));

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
 * (`inventory.ts`) limit the function list to the files of the runner bundles, the only code
 * that sends coverage. `--with-callers` adds caller edges and route links for Fallow Cloud
 * blast-radius analysis; in Fallow 3.52.0, `--exclude-paths` (and `--production`) do not filter
 * those caller-edge sources or detected routes, so they cover the whole repository.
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

/** The command that waits until Fallow Cloud reports each setup step of this SHA as done. */
export const waitCommand = (sha: string, projectId: string = FALLOW_PROJECT_ID): string =>
  `pnpm exec fallow coverage setup --cloud --wait --json --project-id=${projectId} --git-sha=${sha}`;
