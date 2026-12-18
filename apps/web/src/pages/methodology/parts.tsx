/** The parts that the sections of the methodology page share. */
import { TextLink } from "@isagentready/ui/atoms/text-link";
import type { DetailsHTMLAttributes, ReactElement, ReactNode } from "react";
import type { CheckpointLink } from "../../server/methodology.ts";

export const cardClass = "rounded-[20px] border border-border bg-base-200";

export const checkpointHref = (locale: string, id: string): string =>
  `/${locale}/methodology/checkpoints/${id}`;

type MethodDisclosureProps = Omit<
  DetailsHTMLAttributes<HTMLDetailsElement>,
  "className" | "children" | "title"
> & {
  readonly title: string;
  readonly subtitle: string;
  readonly children: ReactNode;
};

/** A card that opens to a long list. */
export const MethodDisclosure = ({
  title,
  subtitle,
  children,
  ...rest
}: MethodDisclosureProps): ReactElement => (
  <details className={`result-disclosure scroll-mt-28 overflow-hidden ${cardClass}`} {...rest}>
    <summary className="flex min-h-11 cursor-pointer items-center gap-3 px-5 py-4 hover:bg-base-content/[0.03] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring sm:px-7">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[15px] leading-5 font-semibold text-base-content">{title}</span>
        <span className="text-[13px] leading-[18px] text-muted">{subtitle}</span>
      </span>
      <span
        className="result-disclosure-caret ph-caret-down-bold size-4 shrink-0 text-muted transition-transform duration-200"
        aria-hidden="true"
      />
    </summary>
    <div className="border-t border-border p-5 sm:px-7">{children}</div>
  </details>
);

export const CheckpointLinks = ({
  locale,
  items,
}: {
  readonly locale: string;
  readonly items: ReadonlyArray<CheckpointLink>;
}): ReactElement => (
  <>
    {items.map((item, index) => (
      <span key={item.id}>
        {index > 0 && <span>, </span>}
        <TextLink href={checkpointHref(locale, item.id)} size="sm">
          {item.name}
        </TextLink>
      </span>
    ))}
  </>
);
