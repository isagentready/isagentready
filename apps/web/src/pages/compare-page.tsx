/**
 * The compare page: `/:locale/compare`, `/:locale/compare/:a` and
 * `/:locale/compare/:a/:b`.
 *
 * The server renders each state as complete HTML: the form (a GET form), the
 * status of the scans (a POST form starts the missing scans; the page loads
 * again every 5 seconds while a scan runs) and the comparison. The swap is a
 * link, and the checkpoints of a category open in a `<details>` element, so
 * the page works without JavaScript. Only the radar of an earlier methodology
 * draws with JavaScript; the category rows give its numbers as text.
 *
 * Text from scanned sites (domains, details, provider names) is data; React
 * renders it as text.
 */
import { m } from "@isagentready/i18n";
import type { CompareResult, CompareView } from "@isagentready/rankings-page/compare-model";
import type { ReactElement } from "react";
import type { StartNotice } from "../server/compare-request.ts";
import type { PageContext } from "../shell/context.ts";
import { PageFooter } from "../shell/page-layout.tsx";
import { Categories } from "./compare/categories.tsx";
import { CompositionSection } from "./compare/composition.tsx";
import { CompareStart, DomainForm } from "./compare/form.tsx";
import { comparePath } from "./compare/outcome.ts";
import { BotProtection, Overview } from "./compare/overview.tsx";
import { ComparePendingView } from "./compare/pending.tsx";
import { Profiles } from "./compare/profiles.tsx";
import { Stages } from "./compare/stages.tsx";
import { compareLoadOf } from "./compare-route.ts";
import { PAGE_WASH } from "./page-wash.ts";
import { StateCard } from "./state-card.tsx";

const CompareResultView = ({
  context,
  view,
}: {
  readonly context: PageContext;
  readonly view: CompareResult;
}): ReactElement => {
  const { locale } = context;
  return (
    <>
      <div className={PAGE_WASH}>
        <div className="content-product px-4 pb-2 pt-6 sm:px-6 lg:pt-16">
          <h1 className="sr-only">
            {m.default_domain_a_vs_domain_b_40bd62d1({
              domain_a: view.a.domain,
              domain_b: view.b.domain,
            })}
          </h1>
          <DomainForm
            locale={locale}
            a={view.a.domain}
            b={view.b.domain}
            swapHref={comparePath(locale, view.b.domain, view.a.domain)}
          />
          <div className="mt-5 lg:mt-9">
            <Overview locale={locale} view={view} />
          </div>
        </div>
      </div>
      <div className="content-product flex flex-col gap-4 px-4 pt-2 sm:px-6 lg:pt-6">
        <BotProtection view={view} />
        {view.comparable && (
          <>
            <Stages locale={locale} view={view} />
            <CompositionSection locale={locale} view={view} />
            <Profiles view={view} />
            <Categories view={view} />
          </>
        )}
      </div>
      <PageFooter context={context} />
    </>
  );
};

const CompareUnavailable = ({ context }: { readonly context: PageContext }): ReactElement => (
  <>
    <section className="content-product px-4 py-8 sm:px-6 sm:py-12">
      <StateCard
        tone="low"
        heading="h1"
        title={m.web_could_not_load_the_comparison_05eede31()}
        description={m.default_something_went_wrong_on_our_end_e14302d9()}
      />
    </section>
    <PageFooter context={context} />
  </>
);

const CompareStateView = ({
  context,
  view,
  notice,
}: {
  readonly context: PageContext;
  readonly view: CompareView;
  readonly notice: StartNotice | null;
}): ReactElement => {
  switch (view.state) {
    case "select":
      return <CompareStart context={context} view={view} />;
    case "pending":
      return <ComparePendingView context={context} view={view} notice={notice} />;
    case "compare":
      return <CompareResultView context={context} view={view} />;
    default: {
      const exhaustive: never = view;
      return exhaustive;
    }
  }
};

export const CompareLoadView = ({
  context,
  loaded,
  notice = null,
}: {
  readonly context: PageContext;
  readonly loaded: unknown;
  readonly notice?: StartNotice | null | undefined;
}): ReactElement | null => {
  const load = compareLoadOf(loaded);
  if (load === undefined) {
    return null;
  }
  return load.kind === "view" ? (
    <CompareStateView context={context} view={load.view} notice={notice} />
  ) : (
    <CompareUnavailable context={context} />
  );
};
