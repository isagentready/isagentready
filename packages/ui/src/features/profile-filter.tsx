import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { bandColor, type ScoreBand } from "../lib/helpers.tsx";

export type ProfileOption = {
  readonly id: string;
  readonly label: string;
  /** The score text, for example "79 · B", or the reason for no score. */
  readonly value: string;
  readonly band: ScoreBand | null;
  /** False for a profile without a score. Its button is disabled. */
  readonly available: boolean;
};

export type ProfileFilterProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "className" | "children" | "onSelect"
> & {
  readonly profiles: ReadonlyArray<ProfileOption>;
  /** The id of the pressed profile, or `null` when no filter applies. */
  readonly active: string | null;
  /** Called with the profile id, or with `null` when the pressed button is pressed again. */
  readonly onSelect: (profile: string | null) => void;
  /** The visible label of the group. */
  readonly label: string;
  readonly className?: string | undefined;
};

const profileIcons: Readonly<Record<string, string>> = {
  ai_search_visibility: "ph-magnifying-glass-bold",
  browser_agent_usability: "ph-globe-bold",
  api_tool_readiness: "ph-brackets-angle-bold",
};

/** Splits a profile value such as `80/100 · A` into its leading score and the rest. */
const scoreParts = (value: string): { readonly score: string; readonly suffix: string | null } => {
  const match = /^(\d+)(.*)$/.exec(value);
  const score = match?.[1];
  const rest = match?.[2]?.trim() ?? "";
  return score === undefined
    ? { score: value, suffix: null }
    : { score, suffix: rest === "" ? null : rest };
};

/** Toggle buttons that filter a result by profile. A second press of the pressed button removes the filter. */
export const ProfileFilter = ({
  profiles,
  active,
  onSelect,
  label,
  id,
  className,
  ...rest
}: ProfileFilterProps): ReactElement => {
  const labelId = `${id ?? "profile-filter"}-label`;
  return (
    <div id={id} data-profile-filter="" className={className} {...rest}>
      <p id={labelId} className="mb-2 text-xs text-base-content/65">
        {label}
      </p>
      <div role="group" aria-labelledby={labelId} className="flex flex-wrap items-center gap-2">
        {profiles.map((profile) => {
          const pressed = active === profile.id;
          const parts = scoreParts(profile.value);
          return (
            <button
              key={profile.id}
              type="button"
              data-profile-lens={profile.id}
              aria-pressed={pressed ? "true" : "false"}
              disabled={!profile.available}
              onClick={() => onSelect(pressed ? null : profile.id)}
              className={cx(
                "inline-flex min-h-11 items-center gap-3 rounded-full border px-3.5 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60",
                pressed
                  ? "border-ink bg-ink text-ink-content hover:bg-ink"
                  : "border-border bg-base-200 text-base-content hover:bg-base-300",
              )}
            >
              <span
                className={cx(
                  "flex size-7 shrink-0 items-center justify-center rounded-full",
                  pressed ? "bg-white/10 text-brand-teal" : "bg-base-300 text-base-content",
                )}
                aria-hidden="true"
              >
                <span className={cx(profileIcons[profile.id] ?? "ph-funnel-bold", "size-4")} />
              </span>
              <span className="min-w-0">
                <span className="block font-semibold leading-[18px]">{profile.label}</span>
              </span>
              <span className="ml-auto flex shrink-0 items-baseline gap-1.5">
                <span
                  className={cx(
                    "font-display text-[22px] font-extrabold leading-none tabular-nums",
                    pressed
                      ? "text-brand-teal"
                      : profile.band !== null
                        ? bandColor(profile.band)
                        : "text-muted",
                  )}
                >
                  {parts.score}
                </span>
                {parts.suffix !== null && (
                  <span
                    className={cx(
                      "font-mono text-[10px] font-medium leading-none",
                      pressed ? "text-ink-content/65" : "text-muted",
                    )}
                  >
                    {parts.suffix}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
