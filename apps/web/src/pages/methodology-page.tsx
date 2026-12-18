/** The methodology page of the current version and of each earlier version. */
import { m } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import type { ReactElement } from "react";
import type { MethodologyPageData } from "../server/methodology.ts";
import { type PageContext, shellSite } from "../shell/context.ts";
import { type Head, notFoundHead, pageHead } from "../shell/head.ts";
import { PageFooter } from "../shell/page-layout.tsx";
import { localeUrl } from "../shell/site.ts";
import { HistorySection } from "./methodology/history.tsx";
import { ScoringSection } from "./methodology/scoring.tsx";
import { SpecSection } from "./methodology/spec.tsx";
import { InfoNote } from "./info-note.tsx";
import { MetaBar } from "./meta-bar.tsx";
import { PageIntro, productPageClass } from "./page-intro.tsx";

type HeadMatch = { readonly context: PageContext; readonly pathname: string };

/** Document head for a historical methodology version route. */
export const methodologyVersionHead = (
  match: HeadMatch,
  loaderData: MethodologyPageData | null | undefined,
): Head => {
  if (loaderData === undefined || loaderData === null) {
    return notFoundHead(match);
  }
  const site = shellSite(match.context.shell);
  const { version } = loaderData;
  return pageHead(match, {
    pageTitle: `${m.methodology_methodology_0d8d520a()} ${version}`,
    seo: {
      title: `${m.methodology_methodology_0d8d520a()} ${version}`,
      description: m.methodology_how_isagentready_checks_websites_for_ai_c4f701ca(),
      robots: "noindex, follow",
      url: localeUrl(site, match.context.locale, `/methodology/${encodeURIComponent(version)}`),
    },
  });
};

const jumpLinks = [
  ["#methodology-spec", m.methodology_the_spec_f37afee5],
  ["#scoring", m.methodology_scoring_policy_276ffaf2],
  ["#methodology-checkpoints", m.methodology_checkpoints_7542a476],
  ["#changelog", m.methodology_changelog_ca46b7d7],
] as const;

const VersionBar = ({ data }: { readonly data: MethodologyPageData }): ReactElement => {
  const { currentVersion, version } = data;
  return (
    <MetaBar
      pill={
        <span data-methodology-version="">
          {version === currentVersion
            ? m.methodology_current_version_version_0cd0a48f({ version })
            : m.methodology_version_version_579c32cc({ version })}
        </span>
      }
      linksLabel={m.web_on_this_page_19c98a95()}
      links={jumpLinks.map(([href, label]) => ({ href, label: label() }))}
    >
      <span className="text-sm leading-5 text-muted">
        {`${m.methodology_aligned_with_d0efaf83()} `}
        <TextLink
          href="https://www.agentready.org/"
          size="sm"
          className="font-semibold text-base-content"
        >
          {m.methodology_agentready_org_spec_version_895d3bf9({ version: data.specVersion })}
        </TextLink>
      </span>
    </MetaBar>
  );
};

export const MethodologyPage = ({
  context,
  data,
}: {
  readonly context: PageContext;
  readonly data: MethodologyPageData;
}): ReactElement => {
  const { locale } = context;
  return (
    <>
      <div className={productPageClass}>
        <PageIntro
          trail={[{ label: m.default_home_5f47dfe0(), href: `/${locale}/` }]}
          current={m.methodology_methodology_0d8d520a()}
          headingId="methodology-heading"
          title={m.methodology_methodology_0d8d520a()}
          lead={m.methodology_how_isagentready_checks_websites_for_ai_c4f701ca()}
          level="index"
        />
        <VersionBar data={data} />
        {data.version !== data.currentVersion && (
          <div data-historical-version="" className="sm:-mt-6">
            <InfoNote
              text={m.web_this_is_an_earlier_methodology_version_da1f1af7({
                version: data.currentVersion,
              })}
              link={{
                href: `/${locale}/methodology`,
                label: m.methodology_current_version_version_0cd0a48f({
                  version: data.currentVersion,
                }),
              }}
            />
          </div>
        )}
        <ScoringSection locale={locale} data={data} />
        <SpecSection locale={locale} data={data} />
        <HistorySection locale={locale} data={data} />
      </div>
      <PageFooter context={context} />
    </>
  );
};
