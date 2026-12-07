/**
 * The fail rate of a checkpoint in the latest benchmark. Owner: rankings and compare (benchmarks).
 * Phoenix reads it from the database with `CheckpointCatalog.aggregate/1`. Until the owner loads
 * it from the API, the checkpoint page has no aggregate, as Phoenix without benchmark rows.
 */
import { m } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import type { ReactElement } from "react";

type CheckpointAggregate = {
  readonly applicableFailRate: number | null;
  readonly applicableDenominator: number;
  readonly benchmarkVersion: string;
};

/** Loads the aggregate of a checkpoint. The owner replaces this placeholder. */
export const loadCheckpointAggregate = async (_id: string): Promise<CheckpointAggregate | null> =>
  null;

export const CheckpointFailRate = ({
  locale,
  aggregate,
}: {
  readonly locale: string;
  readonly aggregate: CheckpointAggregate | null;
}): ReactElement | null =>
  aggregate === null || aggregate.applicableFailRate === null ? null : (
    <p className="mt-4 text-sm" data-fail-rate="">
      {`${m.methodology_rate_of_the_scanned_sites_where_cabb39ec({
        rate: `${Math.round(aggregate.applicableFailRate * 100)}%`,
      })} `}
      <TextLink
        href={`/${locale}/research/state-of-agent-ready-web/${aggregate.benchmarkVersion}`}
        variant="muted"
        size="sm"
      >
        {m.methodology_benchmark_version_count_sites_1531af3b({
          version: aggregate.benchmarkVersion,
          count: aggregate.applicableDenominator,
        })}
      </TextLink>
    </p>
  );
