/** A blue note with one link, for a page that shows an earlier or a retired state. */
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";

export const InfoNote = ({
  text,
  link,
}: {
  readonly text: string;
  readonly link: { readonly href: string; readonly label: string } | null;
}): ReactElement => (
  <div className="flex items-start gap-2.5 rounded-[12px] border border-secondary/30 bg-secondary/8 p-3.5">
    <span className="ph-info-bold mt-px size-[18px] shrink-0 text-secondary" aria-hidden="true" />
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-sm leading-5 font-medium text-base-content">{text}</p>
      {link !== null && (
        <p>
          <Link
            href={link.href}
            className="rounded text-sm leading-5 font-bold text-secondary underline decoration-1 underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {link.label}
          </Link>
        </p>
      )}
    </div>
  </div>
);
