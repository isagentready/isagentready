/** The page links below the blog index: square page numbers and text links at both ends. */
import { m } from "@isagentready/i18n";
import { pageHref, pageNumbers } from "@isagentready/ui/atoms/pagination";
import { ArrowText } from "@isagentready/ui/features/blog-arrow";
import { Link } from "@isagentready/ui/link";
import type { ReactElement } from "react";
import { focusRing } from "../pages/sections.tsx";

const box =
  "inline-flex h-11 min-w-11 items-center justify-center rounded-[12px] text-sm leading-[18px] font-semibold tabular-nums";

const linkBox = `${box} border transition-colors duration-200 hover:bg-base-content/5 ${focusRing}`;

const stepBox = `${linkBox} border-(--field-border) px-4`;

/** The first page has no page parameter, so each page has one URL. */
const hrefOf = (baseUrl: string, page: number): string =>
  page === 1 ? baseUrl : pageHref(baseUrl, page);

export const BlogPagination = ({
  page,
  totalPages,
  baseUrl,
}: {
  readonly page: number;
  readonly totalPages: number;
  readonly baseUrl: string;
}): ReactElement | null =>
  totalPages <= 1 ? null : (
    <nav
      aria-label={m.web_blog_pages_a7d4358b()}
      className="mt-10 flex flex-wrap items-center justify-center gap-1.5"
    >
      {page > 1 && (
        <Link
          href={hrefOf(baseUrl, page - 1)}
          aria-label={m.default_previous_page_42b63909()}
          className={stepBox}
        >
          <ArrowText label={m.web_previous_d9e19d16()} direction="left" />
        </Link>
      )}
      {pageNumbers(page, totalPages, 5).map((item, index) =>
        item === "ellipsis" ? (
          <span key={`gap-${index}`} aria-hidden="true" className="w-5 text-center text-muted">
            …
          </span>
        ) : item === page ? (
          <span
            key={item}
            aria-current="page"
            className={`${box} bg-ink text-ink-content dark:bg-base-content dark:text-base-100`}
          >
            {item}
          </span>
        ) : (
          <Link
            key={item}
            href={hrefOf(baseUrl, item)}
            aria-label={m.default_page_page_of_total_22f2d748({
              page: String(item),
              total: String(totalPages),
            })}
            className={`${linkBox} border-border`}
          >
            {item}
          </Link>
        ),
      )}
      {page < totalPages && (
        <Link
          href={hrefOf(baseUrl, page + 1)}
          aria-label={m.default_next_page_888c8aa5()}
          className={stepBox}
        >
          <ArrowText label={m.web_next_13c0fe4a()} />
        </Link>
      )}
    </nav>
  );
