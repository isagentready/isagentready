import type { ReactElement, ReactNode } from "react";

/** A card with a numbered table: the title, a note on how to read it and the table. */
export const TableCard = ({
  id,
  title,
  note,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly note?: string | undefined;
  readonly children: ReactNode;
}): ReactElement => (
  <section
    aria-labelledby={id}
    className="min-w-0 rounded-[20px] border border-border bg-base-200 px-[10px] py-5"
  >
    <h2
      id={id}
      className="mt-2 px-4 font-display text-[22px] font-extrabold leading-7 tracking-[-0.015em] text-base-content"
    >
      {title}
    </h2>
    {note !== undefined && (
      <p className="mt-1.5 px-4 font-body text-[13px] leading-[150%] text-muted">{note}</p>
    )}
    <div className="mt-[10px]">{children}</div>
  </section>
);
