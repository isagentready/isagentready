import { m } from "@isagentready/i18n";
import type { CompareResult, ProfilePair } from "@isagentready/rankings-page/compare-model";
import type { ReactElement } from "react";
import { cx } from "../scan/cx.ts";
import { profileScore } from "./outcome.ts";
import { Bar, Difference, SiteLegend } from "./parts.tsx";

const tones = ["bg-primary", "bg-base-content/55"] as const;

/** The score of one site. The bars of the two sites start at the line between them. */
const ProfileBar = ({
  domain,
  score,
  first,
}: {
  readonly domain: string;
  readonly score: number | null;
  readonly first: boolean;
}): ReactElement => (
  <div
    className={cx(
      "flex min-w-0 flex-1 items-center gap-[10px] lg:flex-none",
      !first && "flex-row-reverse",
    )}
  >
    <span className="sr-only">{domain}</span>
    <span
      className={cx(
        "flex w-12 shrink-0 whitespace-nowrap font-mono text-[13px] leading-4",
        first && "justify-end",
        score === null ? "font-semibold text-muted" : "font-bold text-base-content",
      )}
    >
      {score ?? m.web_n_a_6ceeba9b()}
    </span>
    {score === null ? (
      <span
        className="h-2 min-w-0 grow rounded-full border border-dashed border-[var(--field-border)] lg:w-[184px] lg:grow-0"
        aria-hidden="true"
      />
    ) : (
      <Bar
        score={score}
        tone={first ? tones[0] : tones[1]}
        className={cx("min-w-0 grow lg:w-[184px] lg:grow-0", first && "justify-end")}
      />
    )}
  </div>
);

const ProfileRow = ({
  profile,
  view,
}: {
  readonly profile: ProfilePair;
  readonly view: CompareResult;
}): ReactElement => {
  const a = profileScore(profile.a);
  const b = profileScore(profile.b);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-3 border-b border-border py-4 last:border-b-0 lg:flex-nowrap lg:gap-x-6">
      <p className="min-w-0 grow text-base font-semibold leading-5 text-base-content lg:w-[240px] lg:grow-0">
        {profile.label}
      </p>
      <div className="flex shrink-0 lg:order-last lg:ml-auto">
        <Difference
          view={view}
          a={a}
          b={b}
          none={m.web_not_comparable_df323644()}
          format={(count) => m.web_count_pt_de7c48bb({ count })}
          className="border border-score-high/65"
        />
      </div>
      <div className="flex w-full items-center gap-3 lg:contents">
        <ProfileBar domain={view.a.domain} score={a} first />
        <span className="h-6 w-0.5 shrink-0 bg-border" aria-hidden="true" />
        <ProfileBar domain={view.b.domain} score={b} first={false} />
      </div>
    </li>
  );
};

/** The scores of both sites for each purpose. */
export const Profiles = ({ view }: { readonly view: CompareResult }): ReactElement => (
  <section
    id="compare-profiles"
    aria-labelledby="compare-profiles-title"
    className="rounded-[20px] border border-border bg-base-200 px-5 pb-3 pt-[22px] lg:px-7"
  >
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pb-1.5">
      <h2
        id="compare-profiles-title"
        className="font-body text-sm font-semibold leading-[18px] tracking-normal text-base-content"
      >
        {m.web_purpose_profiles_05b4c1c7()}
      </h2>
      <SiteLegend view={view} tones={[[tones[0]], [tones[1]]]} />
    </div>
    {view.profiles.length === 0 ? (
      <p className="py-4 text-sm leading-[21px] text-muted">
        {m.web_no_purpose_profile_scores_in_this_97aa2e02()}
      </p>
    ) : (
      <ul>
        {view.profiles.map((profile) => (
          <ProfileRow key={profile.label} profile={profile} view={view} />
        ))}
      </ul>
    )}
  </section>
);
