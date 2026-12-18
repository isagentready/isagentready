import { m } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { NavCard } from "@isagentready/ui/cards/nav-card";
import { StatCard } from "@isagentready/ui/cards/stat-card";
import { Hero } from "@isagentready/ui/features/hero";
import { DevToolsCard } from "@isagentready/ui/features/platform-install";
import { sourceCodeUrl } from "@isagentready/ui/layout/footer";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { listPosts } from "../../blog/posts.ts";
import { aboutFaqs, faqJsonLd } from "../../pages/about-faqs.ts";
import { shellSite } from "../../shell/context.ts";
import { mcpPlatforms, skillPlatforms } from "../../shell/dev-tools.ts";
import { breadcrumbList, pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl } from "../../shell/site.ts";
import { ScanEntryForm } from "../../slots/scan-entry.tsx";
import { FaqList, PostsSection } from "../../pages/sections.tsx";
import { WebMcpAbout } from "../../pages/webmcp-about.tsx";

const SectionHeader = ({
  title,
  subtitle,
}: {
  readonly title: string;
  readonly subtitle: string;
}): ReactElement => (
  <div className="mb-10 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
    <h2 className="max-w-2xl font-display text-3xl font-extrabold leading-[105%] tracking-[-0.02em] text-base-content sm:text-[40px]">
      {title}
    </h2>
    <p className="max-w-md font-body text-[15px] leading-[155%] text-muted sm:text-right">
      {subtitle}
    </p>
  </div>
);

/** A port of `AboutLive` for isagentready.com. */
const About = (): ReactElement => {
  const context = Route.useRouteContext();
  const { locale } = context;
  const { methodology } = context.shell;
  const site = shellSite(context.shell);
  const posts = site.showBlog
    ? listPosts(locale)
        .filter((post) => post.tags.includes("seo"))
        .slice(0, 3)
    : [];
  const faqs = aboutFaqs(site.key, methodology.checkpointCount);
  if (site.key === "webmcpaudit") {
    return <WebMcpAbout context={context} faqs={faqs} />;
  }
  const path = (rest: string): string => `/${locale}${rest}`;
  return (
    <>
      <div className="paper-hero-wash">
        <Hero
          size="lg"
          editorial
          title={m.default_can_ai_systems_use_your_website_b70510e9()}
          subtitle={m.default_crawlers_discover_and_retrieve_content_browser_ddc0682a()}
        >
          <ScanEntryForm
            locale={locale}
            origin={{ type: "about" }}
            size="lg"
            placeholder={m.default_enter_website_url_ef09c32b()}
            buttonText={m.web_scan_now_1d74dd36()}
            id="about-footer-scan-form"
            toolName={null}
            className="mx-auto"
          />
        </Hero>
      </div>

      <section className="content-product border-t border-border px-4 sm:px-6 py-16 sm:py-20">
        <SectionHeader
          title={m.default_the_shift_0ac9df7a()}
          subtitle={m.default_isagentready_measures_machine_readable_web_signals_f3b4c95d()}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <StatCard
            surface="default"
            label={m.default_ai_bot_directives_711bd6a6()}
            value="13"
            animateTo={13}
            icon="ph-robot-bold"
            variant="muted"
            secondaryText={m.default_gptbot_claudebot_amazonbot_google_extended_and_cd8f2657()}
          />
          <StatCard
            surface="default"
            label={m.default_checkpoints_5949af76()}
            value={String(methodology.checkpointCount)}
            animateTo={methodology.checkpointCount}
            icon="ph-list-checks-bold"
            variant="muted"
            secondaryText={m.default_across_count_weighted_categories_97560bbb({
              count: methodology.categoryCount,
            })}
          />
        </div>
        <div
          id="about-methodology-link"
          className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border pt-6"
        >
          <TextLink href={path("/methodology")} trailingIcon="ph-arrow-right-bold">
            {m.default_how_we_check_and_score_the_22def244()}
          </TextLink>
          <TextLink
            href={sourceCodeUrl}
            target="_blank"
            rel="noopener noreferrer"
            icon="ph-github-logo-bold"
          >
            {m.web_read_the_source_code_981b5eba()}
          </TextLink>
          <TextLink href={path("/scanner-identity")} icon="ph-fingerprint-bold">
            {m.web_scanner_identity_for_site_owners_5b499e11()}
          </TextLink>
        </div>
      </section>

      <section className="content-product border-t border-border px-4 sm:px-6 py-16 sm:py-20">
        <SectionHeader
          title={m.default_we_test_a_fetchable_html_signal_7ff16e6d()}
          subtitle={m.default_our_scanner_fetches_raw_html_without_ab43a273()}
        />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <AlertCard
            editorial
            surface="default"
            icon="ph-code-bold"
            iconColor="teal"
            title={m.default_fetchable_html_perspective_b716974c()}
            description={m.default_our_scan_evaluates_the_initial_html_653a0bf1()}
          />
          <AlertCard
            editorial
            surface="default"
            icon="ph-robot-bold"
            iconColor="coral"
            title={m.default_every_ai_bot_individually_c5bbf491()}
            description={m.default_we_parse_your_robots_txt_for_fbf95287()}
          />
          <AlertCard
            editorial
            surface="default"
            icon="ph-lightning-bold"
            iconColor="gold"
            title={m.default_emerging_protocols_dc26aa40()}
            description={m.default_we_report_supported_a2a_agent_card_8c6b9115()}
          />
          <AlertCard
            editorial
            surface="default"
            icon="ph-terminal-bold"
            iconColor="default"
            title={m.default_actionable_code_snippets_d149074c()}
            description={m.web_every_failed_checkpoint_comes_with_a_c98d2c29()}
          />
        </div>
        <div className="mt-4">
          <DevToolsCard
            editorial
            variant="compact"
            mcpPlatforms={mcpPlatforms}
            skillPlatforms={skillPlatforms}
          />
        </div>
      </section>

      <section className="content-product border-t border-border px-4 sm:px-6 py-16 sm:py-20">
        <div className="content-reading">
          <SectionHeader
            title={m.default_built_by_a_practitioner_b9a4f32b()}
            subtitle={m.default_isagentready_exists_because_the_standards_are_982700d8()}
          />
          <div className="rounded-[20px] border border-border bg-base-200 p-6 sm:p-8">
            <div className="flex flex-col gap-5">
              <div className="flex items-center gap-4">
                <img
                  src="/images/bart-waardenburg.jpeg"
                  alt="Bart Waardenburg"
                  className="shrink-0 size-16 rounded-full object-cover"
                  width="64"
                  height="64"
                  loading="lazy"
                />
                <div>
                  <p className="text-editorial-heading text-xl mb-0.5">Bart Waardenburg</p>
                  <p className="font-body text-sm text-muted">
                    {m.default_ai_agent_readiness_expert_the_hague_23f92c4c()}
                  </p>
                </div>
              </div>
              <p className="border-t border-border pt-5 font-body text-[15px] leading-[165%] text-base-content/80">
                {m.default_the_web_is_going_through_one_84f68fc7()}
              </p>
              <div className="flex flex-wrap gap-x-6 gap-y-3">
                <TextLink
                  href="https://www.linkedin.com/in/bartwaardenburg"
                  target="_blank"
                  rel="noopener noreferrer"
                  icon="ph-linkedin-logo-bold"
                >
                  LinkedIn
                </TextLink>
                <TextLink
                  href="https://waardenburg.dev"
                  target="_blank"
                  rel="noopener noreferrer"
                  icon="ph-globe-bold"
                >
                  waardenburg.dev
                </TextLink>
                <TextLink
                  href="https://github.com/BartWaardenburg"
                  target="_blank"
                  rel="noopener noreferrer"
                  icon="ph-github-logo-bold"
                >
                  GitHub
                </TextLink>
              </div>
            </div>
          </div>
        </div>
      </section>

      <PostsSection
        locale={locale}
        posts={posts}
        title={m.default_dive_deeper_6f900ae6()}
        subtitle={m.default_learn_how_chatgpt_google_and_claude_9c882965()}
        className="content-product border-t border-border px-4 sm:px-6 py-16 sm:py-20"
      />

      <section className="content-product border-t border-border px-4 sm:px-6 py-16 sm:py-20">
        <div className="content-reading">
          <SectionHeader
            title={m.default_frequently_asked_questions_05f7d363()}
            subtitle={m.default_common_questions_about_ai_agent_readiness_a8e4836b()}
          />
          <FaqList faqs={faqs} />
        </div>
      </section>

      <section className="content-product border-t border-border px-4 sm:px-6 py-16 sm:py-20">
        <SectionHeader
          title={m.default_explore_more_f8edd273()}
          subtitle={m.default_measure_applicable_web_signals_and_get_40f33d15()}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <NavCard
            editorial
            label={m.default_test_your_site_1bfe2bdd()}
            heading={m.web_scan_now_1d74dd36()}
            href={path("/")}
          >
            {m.web_enter_your_url_and_get_a_ce3c3ae1()}
          </NavCard>
          <NavCard
            editorial
            label={m.default_see_who_leads_3fdf9939()}
            heading={m.default_rankings_5b47265c()}
            href={path("/rankings")}
          >
            {m.default_see_how_top_websites_score_across_09d5392a()}
          </NavCard>
          <NavCard
            editorial
            label={m.default_head_to_head_47f038dc()}
            heading={m.default_compare_d78c5032()}
            href={path("/compare")}
          >
            {m.web_compare_two_websites_side_by_side_4f8effea()}
          </NavCard>
        </div>
      </section>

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
