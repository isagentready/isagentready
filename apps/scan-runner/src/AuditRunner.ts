import * as Cloudflare from "@alchemy.run/cloudflare";
import type * as Effect from "effect/Effect";
import type { AuditRunnerAnswer, NextPageRequest, PrepareRequest } from "./audit/protocol.ts";

/**
 * The highest number of audit runner instances, so the highest number of
 * audits at the same time. The Elixir `audits` queue ran one audit at a
 * time. The audit runner has its own instances, so an audit never takes an
 * instance of the free scans.
 */
export const AUDIT_RUNNER_MAX_INSTANCES = 1;

/**
 * The container that runs the network part of the audit steps of one run.
 * This module holds only the typed RPC shape. `auditRuntime.ts` holds the
 * program.
 *
 * Each call does one step: the first page and the discovery (`prepare`), or
 * one page scan (`nextPage`). The answer is data from a hostile site: the
 * Worker decodes and checks it before it stores it.
 */
export class AuditRunner extends Cloudflare.Container<
  AuditRunner,
  {
    /** Answers when the program serves. The host calls it before the deadline starts. */
    ready: () => Effect.Effect<true>;
    prepare: (request: PrepareRequest) => Effect.Effect<AuditRunnerAnswer>;
    nextPage: (request: NextPageRequest) => Effect.Effect<AuditRunnerAnswer>;
    /** Answers when the runner sent the counts of its last work. The host calls it before a destroy. */
    finish: () => Effect.Effect<true>;
  }
>()("AuditRunner") {}
