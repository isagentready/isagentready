import type { ReactElement, ReactNode } from "react";
import type { PageContext } from "../../shell/context.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { PAGE_WASH } from "../page-wash.ts";

/** The page title of the rankings pages. */
export const Title = ({ children }: { readonly children: ReactNode }): ReactElement => (
  <h1 className="text-balance font-display [hyphenate-limit-chars:14] text-[40px] font-extrabold leading-[1.02] tracking-[-0.03em] text-base-content md:text-[60px] lg:text-[84px] lg:leading-[0.92] lg:tracking-[-0.045em]">
    {children}
  </h1>
);

/** The frame of each rankings page: the title on the wash and the list below it. */
export const Frame = ({
  context,
  header,
  children,
}: {
  readonly context: PageContext;
  readonly header: ReactNode;
  readonly children: ReactNode;
}): ReactElement => (
  <>
    <div className={PAGE_WASH}>
      <div className="content-product px-5 pb-2 pt-7 sm:px-6 lg:pt-[86px]">{header}</div>
    </div>
    <section className="content-product flex flex-col gap-4 px-4 pt-[10px] sm:px-6 lg:pt-10">
      {children}
    </section>
    <PageFooter context={context} />
  </>
);
