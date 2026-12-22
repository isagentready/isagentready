/** The section of the home page that explains the score: the Access Gate and the three stages. */
import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { sectionHeading, sectionSpacing } from "./section.ts";

type Stage = {
  readonly id: "find" | "read" | "act";
  readonly title: () => string;
  readonly subtitle: () => string;
  readonly body: () => string;
  readonly weights: ReadonlyArray<readonly [label: () => string, weight: string]>;
  readonly tags: ReadonlyArray<string | (() => string)>;
};

const stages: ReadonlyArray<Stage> = [
  {
    id: "find",
    title: m.web_find_c62a34f0,
    subtitle: m.web_discovering_your_pages_9a76f5fb,
    body: m.web_fetchable_pages_sitemaps_canonical_urls_and_7c510e48,
    weights: [[m.web_access_and_discovery_d295a9ee, "35%"]],
    tags: ["robots.txt", "sitemap.xml", "llms.txt"],
  },
  {
    id: "read",
    title: m.web_read_66329e47,
    subtitle: m.web_parsing_your_content_ece52985,
    body: m.web_clean_semantic_html_structured_data_and_1c8bc345,
    weights: [[m.web_readable_content_6d4d8afe, "35%"]],
    tags: ["JSON-LD", m.web_headings_04a9f56c, m.web_ssr_text_e8445a54],
  },
  {
    id: "act",
    title: m.web_act_d7ff2701,
    subtitle: m.web_completing_tasks_2f0d8e29,
    body: m.web_labelled_forms_semantic_buttons_and_machine_29511a88,
    weights: [
      [m.web_interaction_26d58a69, "15%"],
      [m.web_agent_interfaces_dc97bf10, "15%"],
    ],
    tags: [m.web_form_labels_ca949e98, "MCP", "OpenAPI"],
  },
];

const AccessGate = (): ReactElement => (
  <div className="flex flex-col gap-3 rounded-[16px] border border-dashed border-border px-[18px] py-4 sm:flex-row sm:items-center sm:gap-4">
    <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-ink text-ink-content">
      <span className="ph-shield size-[18px] text-score-high" aria-hidden="true" />
    </span>
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <p className="text-[15px] font-bold leading-5 text-base-content">
        {m.web_access_gate_first_reaching_the_page_6b474aad()}
      </p>
      <p className="text-sm leading-[1.5] text-muted">
        {m.web_a_bot_challenge_waf_block_or_0398042b()}
      </p>
    </div>
    <span className="shrink-0 text-sm font-medium leading-5 text-muted">
      {m.web_not_scored_64015316()}
    </span>
  </div>
);

const StageCard = ({ stage }: { readonly stage: Stage }): ReactElement => (
  <article
    data-stage={stage.id}
    className="flex flex-col rounded-[20px] border border-border bg-base-200 p-7"
  >
    <h3 className="font-display text-[44px] font-extrabold leading-[0.9] tracking-[-0.035em] text-base-content md:text-[34px] lg:text-[52px] xl:text-[64px]">
      {stage.title()}
    </h3>
    <p className="mt-4 text-lg font-bold leading-[1.3] text-base-content">{stage.subtitle()}</p>
    <p className="mt-2 text-sm leading-[1.55] text-muted">{stage.body()}</p>
    <dl className="mt-[22px] flex flex-col gap-2.5 border-t border-border pt-[18px]">
      {stage.weights.map(([label, weight]) => (
        <div key={label()} className="flex items-center gap-2">
          <dt className="text-[13px] font-semibold leading-4 text-base-content">{label()}</dt>
          <dd className="ml-auto font-mono text-[11px] leading-[14px] text-muted">{weight}</dd>
        </div>
      ))}
    </dl>
    <ul className="mt-[18px] flex flex-wrap items-center gap-1.5">
      {stage.tags.map((tag) => {
        const text = typeof tag === "string" ? tag : tag();
        return (
          <li
            key={text}
            className="rounded-full bg-base-300 px-2 py-1 font-mono text-[10px] font-medium leading-[13px] tracking-[0.02em] text-base-content"
          >
            {text}
          </li>
        );
      })}
    </ul>
  </article>
);

export const StagesSection = (): ReactElement => (
  <section id="stages" className={sectionSpacing}>
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <h2 className={`${sectionHeading} lg:text-[44px] lg:leading-none`}>
          {m.web_three_stages_one_score_63b4f2ee()}
        </h2>
        <p className="max-w-[360px] shrink-0 text-[15px] leading-[1.6] text-muted">
          {m.web_each_checkpoint_tests_one_step_an_dab50958()}
        </p>
      </div>
      <AccessGate />
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {stages.map((stage) => (
          <StageCard key={stage.id} stage={stage} />
        ))}
      </div>
    </div>
  </section>
);
