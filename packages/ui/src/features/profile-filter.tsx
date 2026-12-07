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
      <div role="group" aria-labelledby={labelId} className="grid gap-2 sm:grid-cols-3">
        {profiles.map((profile) => {
          const pressed = active === profile.id;
          return (
            <button
              key={profile.id}
              type="button"
              data-profile-lens={profile.id}
              aria-pressed={pressed ? "true" : "false"}
              disabled={!profile.available}
              onClick={() => onSelect(pressed ? null : profile.id)}
              className={cx(
                "flex min-h-11 items-center justify-between gap-3 rounded-xl bg-base-content/[0.03] px-3 py-2.5 text-left text-sm hover:bg-base-content/[0.06] focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60",
                pressed && "bg-primary/[0.08] font-semibold ring-1 ring-primary/30",
              )}
            >
              <span className="flex items-center gap-2">
                <span className="ph-funnel-bold size-3.5 shrink-0 opacity-50" aria-hidden="true" />
                {profile.label}
              </span>
              <span
                className={cx(
                  "font-display shrink-0 font-bold tabular-nums",
                  profile.band !== null && bandColor(profile.band),
                )}
              >
                {profile.value}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
