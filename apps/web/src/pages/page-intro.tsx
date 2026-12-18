/**
 * The intro of a product page: the breadcrumb, the title and the lead. From the `md` width the
 * lead sits to the right of the title, on its last line.
 */
import { m } from "@isagentready/i18n";
import { Link } from "@isagentready/ui/link";
import { Fragment, type ReactElement, type ReactNode } from "react";

/** The section of a product page: the product width and the space between its blocks. */
export const productPageClass =
  "content-product flex flex-col gap-6 px-5 pt-5 pb-16 sm:gap-12 sm:px-6 sm:pt-[72px] sm:pb-24";

type Crumb = { readonly label: string; readonly href: string };

const crumbLink = [
  "rounded font-medium text-primary transition-colors duration-150 sm:text-muted",
  "hover:text-base-content",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
].join(" ");

/** The path to the page. The last item names the page itself. */
export const PageCrumbs = ({
  trail,
  current,
}: {
  readonly trail: ReadonlyArray<Crumb>;
  readonly current: string;
}): ReactElement => (
  <nav
    aria-label={m.web_breadcrumb_82f00006()}
    className="flex flex-wrap items-center gap-x-1 gap-y-1 text-[13px] leading-4 sm:gap-x-2 sm:text-sm sm:leading-[18px]"
  >
    {trail.map((crumb) => (
      <Fragment key={crumb.href}>
        <Link href={crumb.href} className={crumbLink}>
          {crumb.label}
        </Link>
        <span aria-hidden="true" className="text-primary sm:text-muted">
          {"/"}
        </span>
      </Fragment>
    ))}
    <span
      aria-current="page"
      className="min-w-0 font-medium break-words text-primary sm:font-semibold sm:text-base-content"
    >
      {current}
    </span>
  </nav>
);

/** `index` is the title of an overview page, `detail` is the longer title of a page below it. */
const phoneTitle = {
  index: "max-sm:text-[40px] max-sm:leading-[42px]",
  detail: "max-sm:text-[32px] max-sm:leading-9",
} as const;

export type PageIntroProps = {
  readonly trail: ReadonlyArray<Crumb>;
  readonly current: string;
  readonly headingId: string;
  readonly title: string;
  readonly lead: ReactNode;
  readonly level?: keyof typeof phoneTitle | undefined;
  /**
   * What the lead stands next to on a wide screen. A lead that is higher than a title of one line
   * moves that title down with `title`, and reaches up to the breadcrumb with `header`.
   */
  readonly leadBeside?: "title" | "header" | undefined;
};

export const PageIntro = ({
  trail,
  current,
  headingId,
  title,
  lead,
  level = "detail",
  leadBeside = "title",
}: PageIntroProps): ReactElement => (
  <header
    data-page-intro=""
    className="flex flex-col gap-2 sm:gap-4 lg:grid lg:grid-cols-[minmax(0,680px)_420px] lg:items-end lg:justify-between lg:gap-x-12"
  >
    <PageCrumbs trail={trail} current={current} />
    <h1
      id={headingId}
      className={`min-w-0 font-display font-extrabold tracking-[-0.035em] text-base-content sm:text-[48px] sm:leading-none sm:tracking-[-0.03em] lg:col-start-1 lg:text-[64px] ${phoneTitle[level]}`}
    >
      {title}
    </h1>
    <p
      className={`text-sm leading-[21px] text-muted sm:max-w-2xl sm:text-base sm:leading-[160%] lg:col-start-2 ${
        leadBeside === "title" ? "lg:row-start-2" : "lg:row-span-2 lg:row-start-1"
      }`}
    >
      {lead}
    </p>
  </header>
);

/** The heading of a page section. */
export const sectionHeadingClass =
  "font-display text-[28px] leading-8 font-extrabold tracking-[-0.02em] text-base-content sm:text-[40px] sm:leading-11";

const sectionLeadWidth = {
  wide: "lg:w-[500px] lg:shrink-0",
  narrow: "lg:w-[460px] lg:shrink-0",
  fit: "",
} as const;

/** The heading of a page section, with a lead on its right from the `lg` width. */
export const SectionIntro = ({
  headingId,
  title,
  lead,
  leadWidth = "wide",
}: {
  readonly headingId: string;
  readonly title: string;
  readonly lead: string;
  readonly leadWidth?: keyof typeof sectionLeadWidth | undefined;
}): ReactElement => (
  <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-12">
    <h2 id={headingId} className={`scroll-mt-28 ${sectionHeadingClass}`}>
      {title}
    </h2>
    <p
      className={`text-[15px] leading-6 text-muted max-lg:max-w-2xl ${sectionLeadWidth[leadWidth]}`}
    >
      {lead}
    </p>
  </div>
);
