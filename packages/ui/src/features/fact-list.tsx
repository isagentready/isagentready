import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";

export type Fact = {
  readonly id: string;
  readonly name: string;
  /** True for a fact that is in order, false for a problem. */
  readonly ok: boolean;
  /** The state, for example "Passed" or "bot challenge". */
  readonly value: string;
};

export type FactListProps = Omit<HTMLAttributes<HTMLUListElement>, "className" | "children"> & {
  readonly facts: ReadonlyArray<Fact>;
  readonly className?: string | undefined;
};

/** A short list of facts, each with a check or a cross and its state. The text carries the state, not only the color. */
export const FactList = ({ facts, className, ...rest }: FactListProps): ReactElement => (
  <ul data-fact-list="" className={cx("divide-y divide-base-content/[0.06]", className)} {...rest}>
    {facts.map((fact) => (
      <li
        key={fact.id}
        data-fact={fact.id}
        data-ok={String(fact.ok)}
        className="flex items-center gap-3 py-1.5 text-sm"
      >
        <span
          className={cx(
            "flex size-6 shrink-0 items-center justify-center rounded-full",
            fact.ok ? "bg-success/15 text-success" : "bg-error/15 text-error",
          )}
          aria-hidden="true"
        >
          <span className={cx(fact.ok ? "ph-check-bold" : "ph-x-bold", "size-3")} />
        </span>
        <span className="min-w-0 flex-1">{fact.name}</span>
        <span
          className={cx("text-xs font-semibold", fact.ok ? "text-base-content/65" : "text-error")}
        >
          {fact.value}
        </span>
      </li>
    ))}
  </ul>
);
