import { m } from "@isagentready/i18n";
import { ArrowText } from "@isagentready/ui/features/blog-arrow";
import { Link } from "@isagentready/ui/link";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { listPosts } from "../../blog/posts.ts";
import { aboutFaqs, faqJsonLd } from "../../pages/about-faqs.ts";
import {
  AboutHeader,
  MakerSection,
  ShiftSection,
  SignalSection,
} from "../../pages/about-sections.tsx";
import {
  ArticlesSection,
  ExploreSection,
  FaqSection,
  inlineLink,
  pageColumn,
  ruledSection,
  sectionGap,
} from "../../pages/sections.tsx";
import { WebMcpAbout } from "../../pages/webmcp-about.tsx";
import { shellSite } from "../../shell/context.ts";
import { breadcrumbList, pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl } from "../../shell/site.ts";

/** The about page. webmcpaudit.com has its own page. */
const About = (): ReactElement => {
  const context = Route.useRouteContext();
  const { locale } = context;
  const { methodology } = context.shell;
  const site = shellSite(context.shell);
  const faqs = aboutFaqs(site.key, methodology.checkpointCount);
  if (site.key === "webmcpaudit") {
    return <WebMcpAbout context={context} faqs={faqs} />;
  }
  const posts = listPosts(locale)
    .filter((post) => post.tags.includes("seo"))
    .slice(0, 3);
  return (
    <>
      <div className={`${pageColumn} pb-10`}>
        <AboutHeader locale={locale} version={methodology.version} />
        <ShiftSection locale={locale} methodology={methodology} />
        <SignalSection />
        <MakerSection />
        <ArticlesSection
          locale={locale}
          posts={posts}
          title={m.default_dive_deeper_6f900ae6()}
          subtitle={m.default_learn_how_chatgpt_google_and_claude_9c882965()}
          className={`${sectionGap} ${ruledSection}`}
        >
          <Link
            href={`/${locale}/blog`}
            className={`${inlineLink} w-fit shrink-0 text-sm leading-5`}
          >
            <ArrowText label={m.web_all_articles_3df52981()} />
          </Link>
        </ArticlesSection>
        <FaqSection
          title={m.default_frequently_asked_questions_05f7d363()}
          subtitle={m.default_common_questions_about_ai_agent_readiness_a8e4836b()}
          faqs={faqs}
          openIndex={1}
        />
        <ExploreSection
          subtitle={m.default_measure_applicable_web_signals_and_get_40f33d15()}
          links={[
            {
              heading: m.web_scan_now_1d74dd36(),
              href: `/${locale}/`,
              text: m.web_enter_your_url_and_get_a_ce3c3ae1(),
            },
            {
              heading: m.default_rankings_5b47265c(),
              href: `/${locale}/rankings`,
              text: m.default_see_how_top_websites_score_across_09d5392a(),
            },
            {
              heading: m.default_compare_d78c5032(),
              href: `/${locale}/compare`,
              text: m.web_compare_two_websites_side_by_side_4f8effea(),
            },
          ]}
        />
      </div>
      <PageFooter context={context} />
    </>
  );
};

export const Route = createFileRoute("/$locale/about")({
  head: ({ match }) => {
    const site = shellSite(match.context.shell);
    const { locale } = match.context;
    const title = m.default_ai_agent_readiness_how_we_measure_038f2534();
    return pageHead(match, {
      pageTitle: title,
      seo: {
        title,
        description: m.web_learn_how_isagentready_measures_ai_agent_bde40d4c(),
        url: localeUrl(site, locale, "/about"),
        jsonLd: [
          breadcrumbList([
            [m.default_home_5f47dfe0(), localeUrl(site, locale, "/")],
            [m.default_about_82b26a00(), localeUrl(site, locale, "/about")],
          ]),
          faqJsonLd(aboutFaqs(site.key, match.context.shell.methodology.checkpointCount)),
        ],
      },
    });
  },
  component: About,
});
