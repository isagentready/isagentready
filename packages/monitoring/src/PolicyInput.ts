/**
 * The validation of a new policy version. Port of `insert_policy/3` and its
 * `validate_*` helpers of `Isagentready.Monitoring`.
 *
 * Deliberate differences from Elixir:
 *
 * - The input passes a schema with size limits first: at most 200 required
 *   checks and 200 exceptions, short ids, a reason of at most 1 000
 *   characters. Elixir stores any map that the caller sends.
 * - Each stored check keeps only `id` and `minimum_status`; each exception
 *   keeps only `checkpoint_id`, `reason` and `expires_at`. Elixir stores
 *   extra keys as they arrive.
 */
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import type { InvalidInputCode } from "./Errors.ts";
import {
  isProfileApplicable,
  isStablePolicyCheckpoint,
  profileNames,
  STABLE_CORE,
} from "./PolicyProfiles.ts";
import type { EvaluatedScan } from "./Evaluator.ts";
import { unicodeTrim } from "./Ownership.ts";
import { parseIsoMicros } from "./Values.ts";

const MAX_EXCEPTION_DAYS_MS = 90 * 86_400_000;
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const Short = Schema.String.check(Schema.isMaxLength(64));

/** The request body of a new policy, after the schema. */
export const PolicyParams = Schema.Struct({
  request_id: Short,
  schema_version: Schema.optional(Schema.NullOr(Short)),
  profile: Schema.optional(Schema.NullOr(Short)),
  baseline_scan_id: Schema.optional(Schema.NullOr(Short)),
  required_checks: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          id: Schema.optional(Schema.NullOr(Short)),
          minimum_status: Schema.optional(Schema.NullOr(Short)),
        }),
      ).check(Schema.isMaxLength(200)),
    ),
  ),
  exceptions: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          checkpoint_id: Schema.optional(Schema.NullOr(Short)),
          reason: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(1000)))),
          expires_at: Schema.optional(Schema.NullOr(Short)),
        }),
      ).check(Schema.isMaxLength(200)),
    ),
  ),
});
export type PolicyParams = typeof PolicyParams.Type;

/** Decodes the body of a policy request. `None` is a validation error. */
export const decodePolicyParams = Schema.decodeUnknownOption(PolicyParams);

/** One problem of a policy request. */
export interface PolicyProblem {
  readonly field:
    | "request_id"
    | "schema_version"
    | "profile"
    | "baseline_scan_id"
    | "monitored_site_id"
    | "required_checks"
    | "exceptions";
  readonly code: InvalidInputCode;
}

/** The baseline scan as the validation reads it. */
export interface PolicyBaseline {
  readonly websiteId: string;
  readonly status: EvaluatedScan["status"];
  readonly evidence: EvaluatedScan;
}

/** The stored form of a valid request. */
export interface ValidPolicy {
  readonly requestId: string;
  readonly profile: string;
  readonly baselineScanId: string;
  readonly methodologyVersion: string;
  readonly requiredChecks: ReadonlyArray<{ readonly id: string; readonly minimum_status: string }>;
  readonly exceptions: ReadonlyArray<{
    readonly checkpoint_id: string;
    readonly reason: string;
    readonly expires_at: string;
  }>;
}

const hasDuplicates = (ids: ReadonlyArray<unknown>): boolean => new Set(ids).size !== ids.length;

const validExpiry = (value: unknown, now: number): boolean => {
  const micros = parseIsoMicros(value ?? "");
  return (
    micros !== undefined && micros > now * 1000 && micros <= (now + MAX_EXCEPTION_DAYS_MS) * 1000
  );
};

const isBlank = (value: string): boolean => unicodeTrim(value) === "";

type Problems = ReadonlyArray<PolicyProblem>;

const problem = (when: boolean, item: PolicyProblem): Problems => (when ? [item] : []);

/** The required fields. */
const fieldProblems = (params: PolicyParams): Problems => [
  ...problem(!UUID.test(params.request_id), { field: "request_id", code: "invalid" }),
  ...problem(params.schema_version !== "1", {
    field: "schema_version",
    code: params.schema_version == null ? "required" : "invalid",
  }),
  ...problem(params.profile == null, { field: "profile", code: "required" }),
  ...problem(params.baseline_scan_id == null, { field: "baseline_scan_id", code: "required" }),
];

/** Port of `validate_policy_owner/3`: a verified site with a current ownership. */
const ownerProblems = (site: PolicySite, now: number): Problems =>
  problem(
    site.status !== "verified" ||
      site.ownershipExpiresAt === null ||
      site.ownershipExpiresAt <= now,
    { field: "monitored_site_id", code: "ownership_not_verified" },
  );

/** Port of `validate_policy_baseline/3`. */
const baselineProblems = (baseline: PolicyBaseline | null, site: PolicySite): Problems => {
  if (baseline === null) {
    return [{ field: "baseline_scan_id", code: "does_not_exist" }];
  }
  if (baseline.websiteId !== site.websiteId) {
    return [{ field: "baseline_scan_id", code: "wrong_website" }];
  }
  if (baseline.status !== "completed") {
    return [{ field: "baseline_scan_id", code: "not_completed" }];
  }
  return problem(baseline.evidence.methodologyVersion === null, {
    field: "baseline_scan_id",
    code: "missing_methodology",
  });
};

/** Port of `validate_policy_profile/2`. */
const profileProblems = (baseline: PolicyBaseline | null, profile: string | null): Problems => {
  if (baseline === null || profile === null) {
    return [];
  }
  if (!profileNames().includes(profile)) {
    return [{ field: "profile", code: "invalid" }];
  }
  return problem(!isProfileApplicable(baseline.evidence, profile), {
    field: "profile",
    code: "profile_not_applicable",
  });
};

type Check = NonNullable<PolicyParams["required_checks"]>[number];
type Exception = NonNullable<PolicyParams["exceptions"]>[number];

const skippedInBaseline = (
  baseline: PolicyBaseline | null,
  profile: string | null,
  id: unknown,
): boolean =>
  baseline !== null &&
  profile === STABLE_CORE &&
  Arr.some(
    baseline.evidence.checkpoints,
    (checkpoint) => checkpoint.checkpointId === id && checkpoint.status === "skip",
  );

const checkProblem = (
  check: Check,
  baseline: PolicyBaseline | null,
  profile: string | null,
): Problems => {
  if (
    profile === null ||
    !isStablePolicyCheckpoint(check.id, profile, baseline?.evidence.methodologyVersion ?? null) ||
    skippedInBaseline(baseline, profile, check.id)
  ) {
    return [{ field: "required_checks", code: "not_stable" }];
  }
  return problem(!["pass", "partial", "fail"].includes(check.minimum_status ?? ""), {
    field: "required_checks",
    code: "invalid_minimum_status",
  });
};

/** Port of `validate_required_checks/2`. */
const checkProblems = (
  checks: ReadonlyArray<Check>,
  baseline: PolicyBaseline | null,
  profile: string | null,
): Problems => [
  ...problem(hasDuplicates(Arr.map(checks, (check) => check.id ?? null)), {
    field: "required_checks",
    code: "duplicate_ids",
  }),
  ...Arr.flatMap(checks, (check) => checkProblem(check, baseline, profile)),
];

const exceptionProblem = (
  exception: Exception,
  requiredIds: ReadonlySet<string | null>,
  now: number,
): Problems => {
  if (!requiredIds.has(exception.checkpoint_id ?? null)) {
    return [{ field: "exceptions", code: "not_required" }];
  }
  if (exception.reason == null || isBlank(exception.reason)) {
    return [{ field: "exceptions", code: "reason_required" }];
  }
  return problem(!validExpiry(exception.expires_at, now), {
    field: "exceptions",
    code: "invalid_expiry",
  });
};

/** Port of `validate_exceptions/2`. */
const exceptionProblems = (
  exceptions: ReadonlyArray<Exception>,
  checks: ReadonlyArray<Check>,
  now: number,
): Problems => {
  const requiredIds = new Set(Arr.map(checks, (check) => check.id ?? null));
  return [
    ...problem(hasDuplicates(Arr.map(exceptions, (exception) => exception.checkpoint_id ?? null)), {
      field: "exceptions",
      code: "duplicate_ids",
    }),
    ...Arr.flatMap(exceptions, (exception) => exceptionProblem(exception, requiredIds, now)),
  ];
};

/** The site fields that the validation reads. */
interface PolicySite {
  readonly websiteId: string;
  readonly status: string;
  readonly ownershipExpiresAt: number | null;
}

/**
 * Validates a policy request against the site and the baseline at `now`.
 * Returns every problem, as the Elixir changeset does, or the stored form.
 */
export const validatePolicy = (input: {
  readonly params: PolicyParams;
  readonly site: PolicySite;
  readonly baseline: PolicyBaseline | null;
  readonly now: number;
}):
  | { readonly ok: true; readonly policy: ValidPolicy }
  | { readonly ok: false; readonly problems: ReadonlyArray<PolicyProblem> } => {
  const { params, baseline, now } = input;
  const profile = params.profile ?? null;
  const checks = params.required_checks ?? [];
  const exceptions = params.exceptions ?? [];
  const problems = [
    ...fieldProblems(params),
    ...ownerProblems(input.site, now),
    ...baselineProblems(baseline, input.site),
    ...profileProblems(baseline, profile),
    ...checkProblems(checks, baseline, profile),
    ...exceptionProblems(exceptions, checks, now),
  ];
  const methodology = baseline?.evidence.methodologyVersion ?? null;
  if (
    !Arr.isReadonlyArrayEmpty(problems) ||
    profile === null ||
    params.baseline_scan_id == null ||
    methodology === null
  ) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    policy: {
      requestId: params.request_id,
      profile,
      baselineScanId: params.baseline_scan_id,
      methodologyVersion: methodology,
      requiredChecks: Arr.map(checks, (check) => ({
        id: check.id ?? "",
        minimum_status: check.minimum_status ?? "",
      })),
      exceptions: Arr.map(exceptions, (exception) => ({
        checkpoint_id: exception.checkpoint_id ?? "",
        reason: exception.reason ?? "",
        expires_at: exception.expires_at ?? "",
      })),
    },
  };
};
