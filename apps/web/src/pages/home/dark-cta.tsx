/** The dark section at the end of the home page: the best website and a second scan form. */
import { m, type Locale } from "@isagentready/i18n";
import type { Row } from "@isagentready/rankings-page/model";
import { GradeTile } from "@isagentready/ui/atoms/grade-tile";
import { ThemeSwitch } from "@isagentready/ui/layout/toggles";
import type { ReactElement } from "react";
import { type HomeData, HomeLiveSections } from "../../slots/home-rankings.tsx";
import { ScanEntryForm } from "../../slots/scan-entry.tsx";

const ShowcaseScore = ({ row }: { readonly row: Row }): ReactElement => (
  <div className="flex shrink-0 flex-col items-start gap-4 lg:items-end">
    <div className="flex items-end gap-1.5">
      <span className="font-display text-[88px] font-extrabold leading-[0.8] tracking-[-0.05em] text-primary sm:text-[120px]">
        {row.score}
      </span>
      <span className="font-mono text-base leading-5 text-muted">/100</span>
    </div>
    <div className="flex items-center gap-2.5">
      <GradeTile grade={row.grade} />
      <span className="text-sm font-semibold leading-[18px] text-base-content">
        {m.web_domain_is_agent_ready_90cc563d({ domain: row.label })}
      </span>
    </div>
  </div>
);

export const DarkCtaSection = ({
  locale,
  home,
  toolDescription,
}: {
  readonly locale: Locale;
  readonly home: HomeData;
  readonly toolDescription: string;
}): ReactElement => (
  <section
    data-theme="dark"
    className="mt-16 w-full bg-[#0B0D12] py-12 text-base-content sm:py-[72px] lg:mt-[120px]"
    style={{
      backgroundImage:
        "radial-gradient(circle farthest-corner at 85% 20% in oklab, #2DD4A81F 0%, #00000000 40%), radial-gradient(circle farthest-corner at 10% 100% in oklab, #FDCD5014 0%, #00000000 40%)",
    }}
  >
    <div className="content-product px-5 sm:px-6">
      <div className="flex items-center gap-2.5">
        <span className="ph-sun size-4 text-muted" aria-hidden="true" />
        <ThemeSwitch />
      </div>
      <div className="mt-9 flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="max-w-[620px] font-display text-[40px] font-extrabold leading-[0.98] tracking-[-0.035em] text-base-content sm:text-[56px]">
            {m.web_scan_a_site_in_30_seconds_0ebc7cdb()}
          </h2>
          <p className="mt-[18px] max-w-[520px] text-[17px] leading-[1.6] text-muted">
            {m.web_enter_a_domain_we_fetch_the_0e4553e5()}
          </p>
        </div>
        <HomeLiveSections data={home}>
          {(load) => {
            const row = load.kind === "view" ? load.view.rows[0] : undefined;
            return row === undefined || row.score < 90 ? null : <ShowcaseScore row={row} />;
          }}
        </HomeLiveSections>
      </div>
      <div className="mt-9">
        <ScanEntryForm
          locale={locale}
          origin={{ type: "home" }}
          variant="dark"
          size="lg"
          id="home-dark-scan-form"
          inputId="home-dark-scan-url"
          placeholder={m.web_yourwebsite_com_5568b4b2()}
          buttonText={m.web_scan_now_1d74dd36()}
          className="!max-w-[820px]"
          toolName={null}
          toolDescription={toolDescription}
        />
      </div>
    </div>
  </section>
);
