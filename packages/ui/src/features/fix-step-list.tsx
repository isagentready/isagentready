import type { HTMLAttributes, ReactElement } from "react";
import { CodeBlock } from "../atoms/code-block.tsx";
import { cx } from "../lib/cx.ts";
import type { HighlightLanguage } from "../lib/highlight-languages.ts";

export type FixStepCode = {
  readonly code: string;
  /** The kind of the code as its title, for example "robots.txt" or "Shell". */
  readonly title: string;
  readonly language: HighlightLanguage;
};

export type FixStep = {
  readonly order: number;
  /** The prose of the step. */
  readonly action: string;
  /** The code of the step, or `null` for a step without code. */
  readonly code: FixStepCode | null;
};

export type FixStepListProps = Omit<HTMLAttributes<HTMLOListElement>, "className" | "children"> & {
  readonly steps: ReadonlyArray<FixStep>;
  readonly className?: string | undefined;
};

/** The steps of a fix: the prose of each step, then its code in a code block with a title and a copy button. */
export const FixStepList = ({ steps, className, ...rest }: FixStepListProps): ReactElement => (
  <ol data-fix-steps="" className={cx("space-y-3", className)} {...rest}>
    {steps.map((step) => (
      <li key={step.order} className="flex gap-3 text-sm">
        <span
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-base-content/[0.07] text-xs font-bold tabular-nums"
          aria-hidden="true"
        >
          {step.order}
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="leading-relaxed">{step.action}</p>
          {step.code !== null && (
            <CodeBlock
              code={step.code.code}
              language={step.code.language}
              title={step.code.title}
              showLanguage={false}
              className="mb-0"
            />
          )}
        </div>
      </li>
    ))}
  </ol>
);
