/**
 * The `details` of a `422` of the monitoring API, as Phoenix writes them.
 *
 * - A channel request: `inspect(changeset.errors)`, a keyword list, newest
 *   error first (`ChannelController.create/2`).
 * - A policy request: `Ecto.Changeset.traverse_errors/2`, a map of each field
 *   to its messages, newest message first (`PolicyController.create/2`).
 *
 * The package stops at the first problem of a channel request; Phoenix can
 * list more than one. `docs/architecture/api-surface.md` lists each
 * difference.
 */
import type { InvalidInput } from "@isagentready/monitoring/Errors";
import type { PolicyRejected } from "@isagentready/monitoring/Sites";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { inspectString } from "../http/frame/inspect.ts";

/** One entry of `changeset.errors`: the field, the message and the options as Elixir text. */
interface ChangesetError {
  readonly field: string;
  readonly message: string;
  readonly options: string;
}

const REQUIRED = "[validation: :required]";
const BLANK = "can't be blank";

const error = (field: string, message: string, options = "[]"): ChangesetError => ({
  field,
  message,
  options,
});

/** `inspect/1` of a keyword list of changeset errors. */
const inspectErrors = (errors: ReadonlyArray<ChangesetError>): string =>
  `[${Arr.join(
    Arr.map(
      errors,
      (entry) => `${entry.field}: {${inspectString(entry.message)}, ${entry.options}}`,
    ),
    ", ",
  )}]`;

const CHANNEL_TARGET_MESSAGES: Readonly<Record<string, string>> = {
  invalid_email: "must be a valid email address",
  not_https: "must use HTTPS",
  invalid_url: "must be a valid webhook URL",
  not_allowed: "is not allowed",
};

const fieldOf = (body: unknown, name: string): unknown =>
  typeof body === "object" && body !== null ? Reflect.get(body, name) : undefined;

/** The errors of a request without a target: `validate_required/2` and the target rule of its kind. */
const missingTarget = (kind: unknown): ReadonlyArray<ChangesetError> => {
  if (kind === "email") {
    return [error("target", "must be a valid email address"), error("target", BLANK, REQUIRED)];
  }
  if (kind === "webhook") {
    return [error("target", "must be a valid webhook URL"), error("target", BLANK, REQUIRED)];
  }
  return [
    error("kind", "is invalid"),
    error("kind", BLANK, REQUIRED),
    error("target", BLANK, REQUIRED),
  ];
};

/** The errors of a channel request that the package refused. */
const channelErrors = (failure: InvalidInput, body: unknown): ReadonlyArray<ChangesetError> => {
  if (failure.field === "target") {
    return [error("target", CHANNEL_TARGET_MESSAGES[failure.code] ?? "is invalid")];
  }
  switch (failure.code) {
    case "ownership_not_verified":
      return [error("monitored_site_id", "ownership is not verified")];
    case "invalid_params": {
      const target = fieldOf(body, "target");
      return target === undefined || target === null
        ? missingTarget(fieldOf(body, "kind"))
        : [error("params", "is invalid")];
    }
    default:
      return failure.field === "kind"
        ? [error("kind", "is invalid"), error("kind", BLANK, REQUIRED)]
        : [error(failure.field, "is invalid", "[type: Ecto.UUID, validation: :cast]")];
  }
};

/** The text of `details` of a refused channel request. */
export const channelDetails = (failure: InvalidInput, body: unknown): string =>
  inspectErrors(channelErrors(failure, body));

const POLICY_MESSAGES: Readonly<Record<string, string>> = {
  required: BLANK,
  invalid: "is invalid",
  does_not_exist: "does not exist",
  wrong_website: "must belong to the monitored website",
  not_completed: "must be completed",
  missing_methodology: "must have a methodology version",
  profile_not_applicable: "selected profile is not applicable",
  ownership_not_verified: "ownership is not verified",
  duplicate_ids: "contains duplicate checkpoint ids",
  not_stable: "is not a stable checkpoint",
  invalid_minimum_status: "has an invalid minimum status",
  not_required: "must reference a required check",
  reason_required: "requires a reason",
  invalid_expiry: "expiry must be in the future and at most 90 days away",
};

type Problem = PolicyRejected["problems"][number];

const has = (problems: ReadonlyArray<Problem>, field: string, code: string): boolean =>
  Arr.some(problems, (problem) => problem.field === field && problem.code === code);

/**
 * The messages of each field in the order of `changeset.errors`, oldest
 * first. `methodology_version` comes from the baseline: Elixir requires it
 * when the baseline is missing or has no methodology. A missing profile with
 * a found baseline also fails the profile rule.
 */
const policyErrors = (
  problems: ReadonlyArray<Problem>,
): ReadonlyArray<readonly [string, string]> => {
  const baselineMissing =
    has(problems, "baseline_scan_id", "does_not_exist") ||
    has(problems, "baseline_scan_id", "required");
  const methodology =
    baselineMissing || has(problems, "baseline_scan_id", "missing_methodology")
      ? [["methodology_version", BLANK] as const]
      : [];
  const messages = Arr.flatMap(problems, (problem): ReadonlyArray<readonly [string, string]> => {
    const message = POLICY_MESSAGES[problem.code] ?? "is invalid";
    return problem.field === "profile" && problem.code === "required" && !baselineMissing
      ? [
          [problem.field, message],
          [problem.field, "is invalid"],
        ]
      : [[problem.field, message]];
  });
  return [...methodology, ...messages];
};

/** `traverse_errors/2`: each field with its messages, newest first. */
export const policyDetails = (
  failure: PolicyRejected,
): Readonly<Record<string, ReadonlyArray<string>>> =>
  Arr.reduce(
    policyErrors(failure.problems),
    Record.empty<string, ReadonlyArray<string>>(),
    (acc, [field, message]) =>
      Record.set(acc, field, [message, ...Option.getOrElse(Record.get(acc, field), () => [])]),
  );
