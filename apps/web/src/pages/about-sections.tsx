/** The sections of the about page of isagentready.com. */
import { m } from "@isagentready/i18n";
import { ArrowText } from "@isagentready/ui/features/blog-arrow";
import { sourceCodeUrl } from "@isagentready/ui/layout/footer";
import { Link } from "@isagentready/ui/link";
import type { ReactElement, ReactNode } from "react";
import type { MethodologyFacts } from "../shell/context.ts";
import { author } from "./page-copy.ts";
import { ScanField } from "./scan-field.tsx";
import {
  Breadcrumb,
  inlineLink,
  pageLead,
  pageTitle,
  panel,
  ruledSection,
  sectionGap,
  sectionText,
  sectionTitle,
} from "./sections.tsx";

/** A large number with a label above it and its meaning below it. */
export const MetricCard = ({
  label,
  value,
  text,
  size,
  children,
}: {
  readonly label: string;
  readonly value: string;
  readonly text: string;
  readonly size: "md" | "lg";
  readonly children?: ReactNode;
}): ReactElement => (
  <div
    className={`flex flex-1 flex-col ${size === "lg" ? "gap-3 p-6 sm:p-7" : "gap-2.5 p-6"} ${panel}`}
  >
    <p className="font-mono text-[11px] leading-[14px] tracking-[0.08em] text-muted uppercase">
      {label}
    </p>
    <p
      className={`font-display font-extrabold tracking-[-0.03em] ${size === "lg" ? "text-[56px] leading-[56px] sm:text-[72px] sm:leading-[72px]" : "text-[40px] leading-[44px] sm:text-5xl sm:leading-[52px]"}`}
    >
      {value}
    </p>
    <p className="text-sm leading-[21px] text-muted">{text}</p>
    {children}
  </div>
);

/** The title and the lead next to a card with the scan form. */
export const AboutHeader = ({
  locale,
  version,
}: {
  readonly locale: string;
  readonly version: string;
}): ReactElement => (
  <header
    data-page-header=""
    className="flex flex-col gap-8 pt-8 sm:pt-[72px] lg:flex-row lg:items-end lg:justify-between lg:gap-16"
  >
    <div className="flex max-w-[620px] flex-col gap-4 sm:gap-5">
      <Breadcrumb locale={locale} current={m.default_about_82b26a00()} />
      <h1 className={pageTitle}>{m.default_can_ai_systems_use_your_website_b70510e9()}</h1>
      <p className={pageLead}>
        {m.default_crawlers_discover_and_retrieve_content_browser_ddc0682a()}
      </p>
    </div>
    <div className={`flex flex-col gap-3 p-5 sm:p-6 lg:w-[468px] lg:shrink-0 ${panel}`}>
      <p className="text-[13px] leading-4 font-semibold">{m.web_test_your_site_6f28dc3d()}</p>
      <ScanField
        size="md"
        locale={locale}
        origin={{ type: "about" }}
        id="about-footer-scan-form"
        toolName={null}
        placeholder={m.default_enter_website_url_ef09c32b()}
        buttonText={m.web_scan_now_1d74dd36()}
      />
      <p className="text-[13px] leading-[18px] text-muted">
        {m.web_free_no_sign_up_methodology_version_6078234f({ version })}
      </p>
    </div>
  </header>
);

/**
 * The weights of the four categories of methodology 2027-01, in percent.
 * `test/about-page.test.tsx` compares them with the weights of the scanner.
 */
export const categoryWeights: ReadonlyArray<readonly [color: string, weight: number]> = [
  ["bg-cat-discovery", 35],
  ["bg-cat-semantics", 35],
  ["bg-cat-interaction", 15],
  ["bg-cat-protocols", 15],
];

const WeightBar = (): ReactElement => (
  <div aria-hidden="true" className="flex gap-[3px] pt-1.5">
    {categoryWeights.map(([color, weight]) => (
      <span key={color} className={`h-1.5 rounded-[3px] ${color}`} style={{ flexGrow: weight }} />
    ))}
  </div>
);

const shiftLink = `${inlineLink} w-fit text-[15px] leading-5 hover:!no-underline`;

/** The line is a border, because a text underline does not go below the arrow icon. */
const ShiftLabel = ({ label }: { readonly label: string }): ReactElement => (
  <span className="border-b border-current">
    <ArrowText label={label} />
  </span>
);

/** What the scanner measures, with the links to the method, the source code and the scanner. */
export const ShiftSection = ({
  locale,
  methodology,
}: {
  readonly locale: string;
  readonly methodology: MethodologyFacts;
}): ReactElement => (
  <section
    className={`${sectionGap} ${ruledSection} grid grid-cols-1 gap-8 lg:grid-cols-[480px_minmax(0,1fr)] lg:gap-16`}
  >
    <div className="flex flex-col gap-4">
      <h2 className={sectionTitle}>{m.default_the_shift_0ac9df7a()}</h2>
      <p className={sectionText}>
        {m.default_isagentready_measures_machine_readable_web_signals_f3b4c95d()}
      </p>
      <div
        id="about-methodology-link"
        className="flex flex-col gap-2.5 pt-2 pointer-coarse:gap-6 pointer-coarse:py-3"
      >
        <Link href={`/${locale}/methodology`} className={shiftLink}>
          <ShiftLabel label={m.default_how_we_check_and_score_the_22def244()} />
        </Link>
        <a href={sourceCodeUrl} target="_blank" rel="noopener noreferrer" className={shiftLink}>
          <ShiftLabel label={m.web_read_the_source_code_981b5eba()} />
        </a>
        <Link href={`/${locale}/scanner-identity`} className={shiftLink}>
          <ShiftLabel label={m.web_scanner_identity_for_site_owners_5b499e11()} />
        </Link>
      </div>
    </div>
    <div className="flex flex-col gap-4 sm:flex-row lg:gap-6">
      <MetricCard
        size="lg"
        label={m.default_ai_bot_directives_711bd6a6()}
        value="13"
        text={m.default_gptbot_claudebot_amazonbot_google_extended_and_cd8f2657()}
      />
      <MetricCard
        size="lg"
        label={m.default_checkpoints_5949af76()}
        value={String(methodology.checkpointCount)}
        text={m.default_across_count_weighted_categories_97560bbb({
          count: methodology.categoryCount,
        })}
      >
        <WeightBar />
      </MetricCard>
    </div>
  </section>
);

const signals: ReadonlyArray<readonly [label: () => string, measured: boolean]> = [
  [m.web_raw_html_afb20c3c, true],
  [m.web_rendered_dom_9f67f93e, false],
  [m.web_screenshots_e17a1f54, false],
];

const checks: ReadonlyArray<readonly [title: () => string, text: () => string]> = [
  [m.default_every_ai_bot_individually_c5bbf491, m.default_we_parse_your_robots_txt_for_3e22154c],
  [m.default_emerging_protocols_dc26aa40, m.default_we_report_supported_a2a_agent_card_8c6b9115],
  [
    m.default_actionable_code_snippets_d149074c,
    m.web_every_failed_checkpoint_comes_with_a_c98d2c29,
  ],
];

/** The signal that the scanner reads, and the signals that it does not read. */
export const SignalSection = (): ReactElement => (
  <section className={`${sectionGap} ${ruledSection} flex flex-col gap-8`}>
    <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-16">
      <h2 className={`max-w-[560px] ${sectionTitle}`}>
        {m.default_we_test_a_fetchable_html_signal_7ff16e6d()}
      </h2>
      <p className={`lg:w-[480px] lg:shrink-0 ${sectionText}`}>
        {m.default_our_scanner_fetches_raw_html_without_ab43a273()}
      </p>
    </div>
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[560px_minmax(0,1fr)] lg:gap-6">
      <div
        data-theme="dark"
        className="flex flex-col gap-3.5 rounded-[20px] bg-ink p-6 text-base-content sm:p-8"
      >
        <h3 className="font-display text-2xl leading-[30px] font-bold text-ink-content sm:text-[26px] sm:leading-8">
          {m.default_fetchable_html_perspective_b716974c()}
        </h3>
        <p className="flex-1 text-[15px] leading-6 text-muted">
          {m.default_our_scan_evaluates_the_initial_html_653a0bf1()}
        </p>
        <dl className="flex flex-col gap-2 pt-2.5 sm:flex-row">
          {signals.map(([label, measured]) => (
            <div
              key={label()}
              className="flex flex-1 flex-col gap-1 rounded-[12px] border border-border px-3 py-2.5"
            >
              <dt className="text-[13px] leading-[18px] font-semibold text-ink-content">
                {label()}
              </dt>
              <dd
                className={`font-mono text-[11px] leading-[14px] ${measured ? "text-primary" : "text-muted"}`}
              >
                {measured ? m.web_measured_ce31e6d7() : m.web_not_measured_0f06cd50()}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="flex flex-col gap-6">
        {checks.map(([title, text]) => (
          <div key={title()} className="flex flex-col gap-2 border-b border-border pb-[22px]">
            <h3 className="font-display text-xl leading-[26px] font-bold">{title()}</h3>
            <p className="text-[15px] leading-[23px] text-muted">{text()}</p>
          </div>
        ))}
      </div>
    </div>
  </section>
);

const profiles: ReadonlyArray<readonly [label: string, href: string]> = [
  ["LinkedIn", author.linkedin],
  ["waardenburg.dev", author.site],
  ["GitHub", author.github],
];

/** The maker of the site, with the links to the profiles. */
export const MakerSection = (): ReactElement => (
  <section
    className={`${sectionGap} ${ruledSection} grid grid-cols-1 gap-8 lg:grid-cols-[480px_minmax(0,1fr)] lg:gap-16`}
  >
    <div className="flex flex-col gap-4">
      <h2 className={sectionTitle}>{m.default_built_by_a_practitioner_b9a4f32b()}</h2>
      <p className={sectionText}>
        {m.default_isagentready_exists_because_the_standards_are_982700d8()}
      </p>
    </div>
    <div className={`flex flex-col gap-5 p-6 sm:p-8 ${panel}`}>
      <div className="flex items-center gap-4">
        <img
          src="/images/bart-waardenburg.jpeg"
          alt=""
          className="size-14 shrink-0 rounded-full object-cover"
          width="56"
          height="56"
          loading="lazy"
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="font-display text-xl leading-[26px] font-bold sm:text-2xl sm:leading-[30px]">
            Bart Waardenburg
          </p>
          <p className="text-sm leading-5 text-muted">
            {m.default_ai_agent_readiness_expert_the_hague_23f92c4c()}
          </p>
        </div>
      </div>
      <p className="text-base leading-[26px]">
        {m.default_the_web_is_going_through_one_84f68fc7()}
      </p>
      <div className="flex flex-wrap gap-x-5 gap-y-3 border-t border-border pt-4">
        {profiles.map(([label, href]) => (
          <a
            key={label}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className={`${inlineLink} text-sm leading-5`}
          >
            <ArrowText label={label} direction="up-right" />
          </a>
        ))}
      </div>
    </div>
  </section>
);
