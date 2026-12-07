/**
 * The messages between the audit runner container and its host. The answer
 * stays untyped JSON on purpose: the Worker decodes it with the wire
 * schemas of `@isagentready/site-audits/engine`.
 */
import type { NextPageInput, PrepareInput } from "@isagentready/site-audits/engine";

export type PrepareRequest = PrepareInput;
export type NextPageRequest = NextPageInput;

export type AuditRunnerAnswer =
  /** The step result: a `Prepared` value or a `PageStep` value. */
  | { readonly _tag: "Done"; readonly value: unknown }
  /** The order URL is not an audit target. Only `prepare` answers this. */
  | { readonly _tag: "InvalidAuditUrl" }
  /** The runner already runs a step. The host must not send a second one. */
  | { readonly _tag: "Busy" };
