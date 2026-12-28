import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { bandColor, type ScoreBand } from "../lib/helpers.tsx";

export type ProfileOption = {
  readonly id: string;
  readonly label: string;
  /** The line below the label, for example the reason for no score. */
  readonly note: string | null;
  /** The score as text, for example "79", or the state of a profile without a score. */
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
  /** The accessible name of the group. */
  readonly label: string;
  readonly className?: string | undefined;
};

const profileIcons: Readonly<Record<string, string>> = {
  ai_search_visibility: "ph-magnifying-glass-bold",
  browser_agent_usability: "ph-globe-bold",
  api_tool_readiness: "ph-code-bold",
};

type ProfileState = "pressed" | "available" | "unavailable";

const stateOf = (profile: ProfileOption, active: string | null): ProfileState => {
  if (active === profile.id) return "pressed";
  return profile.available ? "available" : "unavailable";
};

const pillClasses: Readonly<Record<ProfileState, string>> = {
  pressed: "border-ink bg-ink text-ink-content",
  available: "cursor-pointer border-border bg-base-200 text-base-content hover:bg-base-300",
  unavailable: "cursor-not-allowed border-dashed border-[var(--field-border)] text-muted",
};

const iconClasses: Readonly<Record<ProfileState, string>> = {
  pressed: "bg-[#2dd4a826] text-[#2dd4a8]",
  available: "bg-base-300 text-base-content",
  unavailable: "border border-border text-muted",
};

const valueClass = (profile: ProfileOption, state: ProfileState): string => {
  if (state === "pressed") return "text-[22px] text-[#2dd4a8]";
  return profile.available && profile.band !== null
    ? cx("text-[22px]", bandColor(profile.band))
    : "text-base uppercase text-muted";
};

/** Toggle buttons that filter a result by profile. A second press of the pressed button removes the filter. */
export const ProfileFilter = ({
  profiles,
  active,
  onSelect,
  label,
  className,
  ...rest
}: ProfileFilterProps): ReactElement => (
  <div
    role="group"
    aria-label={label}
    data-profile-filter=""
    className={cx("flex gap-2 sm:flex-wrap sm:gap-2.5", className)}
    {...rest}
  >
    {profiles.map((profile) => {
      const state = stateOf(profile, active);
      return (
        <button
          key={profile.id}
          type="button"
          data-profile-lens={profile.id}
          aria-pressed={state === "pressed" ? "true" : "false"}
          disabled={!profile.available}
          onClick={() => onSelect(state === "pressed" ? null : profile.id)}
          className={cx(
            "inline-flex min-h-11 shrink-0 items-center gap-2.5 rounded-full border py-2 pr-3 pl-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring sm:gap-3 sm:py-2.5 sm:pr-[18px] sm:pl-3",
            pillClasses[state],
          )}
        >
          <span
            className={cx(
              "flex size-8 shrink-0 items-center justify-center rounded-full max-sm:hidden",
              iconClasses[state],
            )}
            aria-hidden="true"
          >
            <span className={cx(profileIcons[profile.id] ?? "ph-funnel-bold", "size-4")} />
          </span>
          <span className="flex min-w-0 flex-col gap-px">
            <span className="text-[13px] font-semibold leading-[18px] whitespace-nowrap sm:text-sm">
              {profile.label}
            </span>
            {profile.note !== null && (
              <span
                className={cx(
                  "text-xs leading-4 whitespace-nowrap max-sm:hidden",
                  state === "pressed" ? "text-[#a3aab9]" : "text-muted",
                )}
              >
                {profile.note}
              </span>
            )}
          </span>
          <span
            className={cx(
              "font-display font-extrabold leading-none tabular-nums max-sm:text-base sm:ml-1.5",
              valueClass(profile, state),
            )}
          >
            {profile.value}
          </span>
        </button>
      );
    })}
  </div>
);
