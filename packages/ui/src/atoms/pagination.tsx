import { m } from "@isagentready/i18n";
import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { Link } from "../lib/link.tsx";

export type PaginationProps = Omit<
  ComponentPropsWithoutRef<"nav">,
  "className" | "children" | "onChange"
> & {
  readonly page: number;
  readonly totalPages: number;
  /** The base URL of the page links. A link goes to `<baseUrl>?page=<n>`, or `&page=<n>` after a query. */
  readonly baseUrl?: string | undefined;
  /** Called with the page number. With it, the pages are buttons, not links. */
  readonly onChange?: ((page: number) => void) | undefined;
  /** The maximum number of visible page numbers. */
  readonly maxVisible?: number | undefined;
  readonly className?: string | undefined;
};

type PageItem = number | "ellipsis";

const range = (from: number, to: number): ReadonlyArray<number> =>
  Array.from({ length: Math.max(to - from + 1, 0) }, (_, index) => from + index);

/** The page numbers with an ellipsis for the pages that do not show. */
export const pageNumbers = (
  current: number,
  total: number,
  maxVisible: number,
): ReadonlyArray<PageItem> => {
  const half = Math.trunc(maxVisible / 2);
  if (total <= maxVisible) {
    return range(1, total);
  }
  if (current <= half + 1) {
    return [...range(1, maxVisible - 1), "ellipsis", total];
  }
  if (current >= total - half) {
    return [1, "ellipsis", ...range(total - maxVisible + 2, total)];
  }
  const side = Math.trunc((maxVisible - 3) / 2);
  return [1, "ellipsis", ...range(current - side, current + side), "ellipsis", total];
};

/** The link of a page. A base URL with a query keeps its query and adds `page`. */
export const pageHref = (baseUrl: string | undefined, page: number): string => {
  const base = baseUrl ?? "";
  return `${base}${base.includes("?") ? "&" : "?"}page=${page}`;
};

type Target = {
  readonly baseUrl: string | undefined;
  readonly onChange: ((page: number) => void) | undefined;
};

const PageTarget = ({
  page,
  target,
  className,
  label,
  children,
}: {
  readonly page: number;
  readonly target: Target;
  readonly className: string;
  readonly label: string;
  readonly children: ReactElement | number;
}): ReactElement => {
  const { onChange } = target;
  return onChange === undefined ? (
    <Link href={pageHref(target.baseUrl, page)} className={className} aria-label={label}>
      {children}
    </Link>
  ) : (
    <button
      type="button"
      className={cx(className, "cursor-pointer")}
      aria-label={label}
      onClick={() => onChange(page)}
    >
      {children}
    </button>
  );
};

const Arrow = ({
  direction,
  disabled,
  page,
  target,
}: {
  readonly direction: "left" | "right";
  readonly disabled: boolean;
  readonly page: number;
  readonly target: Target;
}): ReactElement => {
  const label =
    direction === "left" ? m.default_previous_page_42b63909() : m.default_next_page_888c8aa5();
  const icon = (
    <span
      className={cx(
        direction === "left" ? "ph-caret-left-bold" : "ph-caret-right-bold",
        "size-3.5",
      )}
      aria-hidden="true"
    />
  );
  if (disabled) {
    return (
      <button
        type="button"
        disabled
        className="inline-flex items-center justify-center size-8 rounded-full text-base-content/40 cursor-not-allowed"
        aria-label={label}
      >
        {icon}
      </button>
    );
  }
  return (
    <PageTarget
      page={page}
      target={target}
      label={label}
      className="inline-flex items-center justify-center size-8 rounded-full text-base-content/65 hover:text-base-content hover:bg-base-content/8 active:scale-90 transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      {icon}
    </PageTarget>
  );
};

const PageItemView = ({
  item,
  page,
  totalPages,
  target,
}: {
  readonly item: PageItem;
  readonly page: number;
  readonly totalPages: number;
  readonly target: Target;
}): ReactElement => {
  if (item === "ellipsis") {
    return (
      <span
        className="inline-flex items-center justify-center w-5 text-xs tracking-widest text-base-content/65 select-none"
        aria-hidden="true"
      >
        •••
      </span>
    );
  }
  if (item === page) {
    return (
      <span
        className="relative inline-flex items-center justify-center size-9 rounded-full text-sm font-semibold tabular-nums bg-primary text-primary-content shadow-md shadow-primary/25"
        aria-current="page"
      >
        {item}
      </span>
    );
  }
  return (
    <PageTarget
      page={item}
      target={target}
      label={m.default_page_page_of_total_22f2d748({
        page: String(item),
        total: String(totalPages),
      })}
      className="inline-flex items-center justify-center size-9 rounded-full text-sm font-medium tabular-nums text-base-content/65 hover:text-base-content hover:bg-base-content/8 active:scale-95 transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      {item}
    </PageTarget>
  );
};

/** A pill-shaped pagination bar with page links, or with page buttons when `onChange` is set. */
export const Pagination = ({
  page,
  totalPages,
  baseUrl,
  onChange,
  maxVisible = 5,
  className,
  ...rest
}: PaginationProps): ReactElement | null => {
  if (totalPages <= 1) {
    return null;
  }
  const target = { baseUrl, onChange };
  return (
    <nav
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full bg-base-300/60 backdrop-blur-sm px-2 py-1.5 shadow-sm ring-1 ring-base-content/5",
        className,
      )}
      role="navigation"
      aria-label={m.default_pagination_35136847()}
      {...rest}
    >
      <Arrow direction="left" disabled={page <= 1} page={page - 1} target={target} />
      {pageNumbers(page, totalPages, maxVisible).map((item, index) => (
        <PageItemView
          key={`${index}-${item}`}
          item={item}
          page={page}
          totalPages={totalPages}
          target={target}
        />
      ))}
      <Arrow direction="right" disabled={page >= totalPages} page={page + 1} target={target} />
    </nav>
  );
};
