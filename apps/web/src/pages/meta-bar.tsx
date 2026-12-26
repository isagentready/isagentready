/** The bar below the intro of a page: a label, a short text and links. */
import type { ReactElement, ReactNode } from "react";

type MetaLink = { readonly href: string; readonly label: string };

const linkClass =
  "rounded py-0.5 text-sm leading-5 font-semibold text-primary underline decoration-1 underline-offset-[3px] transition-colors duration-150 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:py-3";

export const MetaBar = ({
  pill,
  children,
  linksLabel,
  links,
}: {
  readonly pill: ReactNode;
  readonly children: ReactNode;
  readonly linksLabel: string;
  readonly links: ReadonlyArray<MetaLink>;
}): ReactElement => (
  <div className="flex flex-col gap-x-6 gap-y-3 rounded-2xl border border-border bg-base-200 px-5 py-3.5 lg:flex-row lg:items-center lg:justify-between">
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
      <span className="rounded-full bg-ink px-3 py-[5px] font-mono text-xs leading-4 font-medium break-words text-ink-content">
        {pill}
      </span>
      {children}
    </div>
    <nav
      aria-label={linksLabel}
      className="flex flex-wrap items-center gap-x-5 gap-y-2 lg:shrink-0"
    >
      {links.map(({ href, label }) => (
        <a key={href} href={href} className={linkClass}>
          {label}
        </a>
      ))}
    </nav>
  </div>
);
